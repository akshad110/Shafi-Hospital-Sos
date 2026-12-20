import mongoose from 'mongoose'
import { Contracts, HIDE, Shifts, Tickets, WorkerReviews, Workers } from '../models.js'
import { changed } from '../realtime.js'
import { escapeRegex, httpError, nowIso, uid } from '../lib/util.js'
import { payForStatus } from '../lib/payRules.js'
import { getHospital } from './accounts.js'
import { listContracts, liveShiftStatus, rulesFor } from './payroll.js'
import type { Contract, Shift, Worker, WorkerReview } from '../types.js'

async function withWorkers(hospitalId: string, shifts: Shift[]) {
  const [workers, contracts] = await Promise.all([
    Workers.find({ hospitalId, id: { $in: [...new Set(shifts.map((item) => item.workerId))] } }, HIDE).lean<Worker[]>(),
    Contracts.find({ hospitalId, id: { $in: [...new Set(shifts.map((item) => item.contractId).filter(Boolean))] } }, HIDE).lean<Contract[]>(),
  ])
  return shifts.map((shift) => {
    const worker = workers.find((item) => item.id === shift.workerId)
    const contract = contracts.find((item) => item.id === shift.contractId)
    const payRules = contract ? rulesFor(contract) : undefined
    return {
      ...shift,
      status: liveShiftStatus(shift),
      workerName: worker?.name || 'Unassigned',
      workerRole: worker?.role || '',
      verified: worker?.verified || false,
      qualifications: worker?.qualifications || [],
      contractTitle: contract?.title || '',
      attendanceLocked: contract?.status === 'paid',
      payRules,
      earned: payRules ? payForStatus(shift.attendance?.status || 'pending', payRules) : 0,
    }
  })
}

export async function listShifts(hospitalId: string, query: { status?: string; department?: string; date?: string; workerId?: string }) {
  const filter: Record<string, unknown> = { hospitalId }
  if (query.department) filter.department = query.department
  if (query.date) filter.date = query.date
  if (query.workerId) filter.workerId = query.workerId
  const rows = await Shifts.find(filter, HIDE).sort({ date: 1, startTime: 1 }).lean<Shift[]>()
  const cards = await withWorkers(hospitalId, rows)
  return query.status ? cards.filter((shift) => shift.status === query.status) : cards
}

export async function getShift(hospitalId: string, id: string) {
  const shift = await Shifts.findOne({ hospitalId, id }, HIDE).lean<Shift>()
  if (!shift) return null
  const [card] = await withWorkers(hospitalId, [shift])
  return card
}

export async function addShiftNote(hospitalId: string, id: string, message: string) {
  const result = await Shifts.updateOne({ hospitalId, id }, { $push: { notes: { id: uid(), message, at: nowIso() } } })
  if (!result.matchedCount) return null
  changed(hospitalId, 'shifts')
  return getShift(hospitalId, id)
}

function inferCategory(worker: Worker): 'mo' | 'nursing' | 'caretaker' | undefined {
  const raw = `${worker.category || ''} ${worker.role || ''}`.toLowerCase().trim()
  if (!raw) return undefined
  if (worker.category === 'mo' || worker.category === 'nursing' || worker.category === 'caretaker') {
    return worker.category
  }
  if (/\bm\.?o\.?\b|medical\s*officer/.test(raw)) return 'mo'
  if (/nursing\s*staff|\bnurse\b|\bnursing\b/.test(raw)) return 'nursing'
  if (/care\s*taker|caretaker|caregiver/.test(raw)) return 'caretaker'
  return undefined
}

function inferCredentialLevel(worker: Worker): 'intern' | 'certified' {
  if (worker.credentialLevel) return worker.credentialLevel
  const text = `${worker.role || ''} ${worker.experience || ''} ${(worker.qualifications || []).join(' ')}`.toLowerCase()
  if (/intern|trainee|student/.test(text)) return 'intern'
  return worker.verified ? 'certified' : 'intern'
}

function normalizePhone(phone?: unknown) {
  return String(phone || '').replace(/\D/g, '').slice(-10)
}

function keysForDoc(doc: Record<string, unknown>) {
  const keys: string[] = []
  for (const field of ['id', 'workerId', 'userId', 'uid', '_id']) {
    const value = doc[field]
    if (value != null && String(value).trim()) keys.push(String(value).trim())
  }
  const phone = normalizePhone(doc.phone || doc.mobile || doc.phoneNumber)
  if (phone.length >= 8) keys.push(`tel:${phone}`)
  const email = String(doc.email || '').trim().toLowerCase()
  if (email) keys.push(`mail:${email}`)
  return keys
}

async function loadExternalWorkerRecords() {
  const db = mongoose.connection.db
  if (!db) return { profiles: [] as Record<string, unknown>[], accounts: [] as Record<string, unknown>[] }
  const safeFind = async (name: string) => {
    try {
      return (await db.collection(name).find({}).toArray()) as Record<string, unknown>[]
    } catch {
      return [] as Record<string, unknown>[]
    }
  }
  const [profiles, accounts] = await Promise.all([safeFind('workerprofiles'), safeFind('workerAccounts')])
  return { profiles, accounts }
}

function build24x7Lookup(profiles: Record<string, unknown>[], accounts: Record<string, unknown>[]) {
  const lookup = new Map<string, boolean>()
  // Accounts first, then workerprofiles so profile setting takes precedence if both exist
  for (const doc of accounts) {
    if (typeof doc.available24x7 !== 'boolean') continue
    for (const key of keysForDoc(doc)) lookup.set(key, doc.available24x7)
  }
  for (const doc of profiles) {
    if (typeof doc.available24x7 !== 'boolean') continue
    for (const key of keysForDoc(doc)) lookup.set(key, doc.available24x7)
  }
  return lookup
}

function lookupAvailable24x7(worker: Record<string, unknown>, lookup: Map<string, boolean>) {
  for (const key of keysForDoc(worker)) {
    if (lookup.has(key)) return lookup.get(key)!
  }
  return Boolean(worker.available24x7)
}

function toWorkerFromExternal(
  profile: Record<string, unknown>,
  account: Record<string, unknown> | undefined,
  hospitalId: string,
  lookup: Map<string, boolean>,
): Worker {
  const id = String(profile.id || profile.workerId || profile.userId || profile._id || account?.id || account?._id || '')
  const name = String(profile.name || profile.fullName || account?.name || account?.fullName || 'Registered Worker')
  const phone = String(profile.phone || profile.mobile || account?.phone || account?.mobile || '')
  const role = String(profile.role || profile.specialty || profile.profession || account?.role || account?.specialty || account?.profession || '')
  const rawCategory = String(profile.category || profile.workerCategory || account?.category || account?.workerCategory || '').trim()
  const toList = (value: unknown) =>
    Array.isArray(value) ? value.map((item) => String(item)).filter(Boolean) : []
  const raw: Worker = {
    id,
    hospitalId,
    name,
    phone,
    role,
    category: (rawCategory || undefined) as Worker['category'],
    credentialLevel: (profile.credentialLevel as Worker['credentialLevel']) || undefined,
    emergencyAvailable: typeof profile.emergencyAvailable === 'boolean' ? profile.emergencyAvailable : true,
    available24x7: lookupAvailable24x7({ ...account, ...profile }, lookup),
    qualifications: toList(profile.qualifications),
    certifications: toList(profile.certifications),
    skills: toList(profile.skills),
    experience: String(profile.experience || 'Experience on profile'),
    verified: Boolean(profile.verified ?? account?.verified ?? false),
    city: String(profile.city || account?.city || ''),
    credentialExpiry: String(profile.credentialExpiry || ''),
    availability: String(profile.availability || (lookupAvailable24x7({ ...account, ...profile }, lookup) ? '24×7 Available' : 'Scheduled hours')),
    ratingAverage: Number(profile.ratingAverage || 0),
    ratingCount: Number(profile.ratingCount || 0),
  }
  return {
    ...raw,
    category: inferCategory(raw),
    credentialLevel: inferCredentialLevel(raw),
  }
}

export async function listWorkers(
  hospitalId: string,
  q?: string,
  filters?: {
    scope?: 'hospital' | 'directory'
    category?: string
    credentialLevel?: string
    emergencyAvailable?: boolean
    available24x7?: boolean
    skill?: string
  },
) {
  const isDirectory = filters?.scope === 'directory'

  const [counts, open, external] = await Promise.all([
    Shifts.aggregate<{ _id: string; total: number }>([{ $match: { hospitalId } }, { $group: { _id: '$workerId', total: { $sum: 1 } } }]),
    Contracts.aggregate<{ _id: string; total: number }>([{ $match: { hospitalId, status: { $in: ['active', 'completed'] } } }, { $group: { _id: '$workerId', total: { $sum: 1 } } }]),
    loadExternalWorkerRecords(),
  ])
  const lookup24x7 = build24x7Lookup(external.profiles, external.accounts)
  const seenKeys = new Set<string>()
  const enriched: (Worker & {
    category?: 'mo' | 'nursing' | 'caretaker'
    credentialLevel: 'intern' | 'certified'
    emergencyAvailable: boolean
    available24x7: boolean
    ratingAverage: number
    ratingCount: number
    assignments: number
    openContracts: number
  })[] = []

  const searchLower = q?.trim().toLowerCase() || ''

  const accountByKey = new Map<string, Record<string, unknown>>()
  for (const acc of external.accounts) {
    for (const key of keysForDoc(acc)) accountByKey.set(key, acc)
  }

  const pushExternal = (primary: Record<string, unknown>, matchedAccount?: Record<string, unknown>) => {
    const docKeys = keysForDoc(primary)
    if (docKeys.some((key) => seenKeys.has(key))) return
    const mapped = toWorkerFromExternal(primary, matchedAccount, hospitalId, lookup24x7)
    if (!mapped.id) return
    // Strictly allow only the 3 registered categories (mo, nursing, caretaker) in directory mode
    if (isDirectory && !mapped.category) return
    if (searchLower) {
      const hay = `${mapped.name} ${mapped.role} ${mapped.city} ${(mapped.skills || []).join(' ')} ${(mapped.qualifications || []).join(' ')}`.toLowerCase()
      if (!hay.includes(searchLower)) return
    }
    for (const key of docKeys) seenKeys.add(key)
    if (matchedAccount) {
      for (const key of keysForDoc(matchedAccount)) seenKeys.add(key)
    }
    enriched.push({
      ...mapped,
      category: mapped.category,
      credentialLevel: mapped.credentialLevel || 'intern',
      emergencyAvailable: mapped.emergencyAvailable ?? true,
      available24x7: Boolean(mapped.available24x7),
      ratingAverage: mapped.ratingAverage || 0,
      ratingCount: mapped.ratingCount || 0,
      assignments: counts.find((row) => row._id === mapped.id)?.total || 0,
      openContracts: open.find((row) => row._id === mapped.id)?.total || 0,
    })
  }

  if (isDirectory) {
    // Urgent SOS directory: fetch ONLY registered users from workerprofiles & workerAccounts (no demo data from `workers`)
    for (const profile of external.profiles) {
      const profileKeys = keysForDoc(profile)
      const matchedAccount = profileKeys.map((key) => accountByKey.get(key)).find(Boolean)
      pushExternal(profile, matchedAccount)
    }
    for (const account of external.accounts) {
      pushExternal(account, account)
    }
  } else {
    const filter: Record<string, unknown> = { hospitalId }
    if (q) {
      const pattern = new RegExp(escapeRegex(q), 'i')
      filter.$or = [{ name: pattern }, { role: pattern }, { skills: pattern }]
    }
    const workers = await Workers.find(filter, HIDE).sort({ name: 1 }).lean<Worker[]>()
    for (const worker of workers) {
      const wKeys = keysForDoc(worker as unknown as Record<string, unknown>)
      if (wKeys.some((key) => seenKeys.has(key))) continue
      for (const key of wKeys) seenKeys.add(key)
      enriched.push({
        ...worker,
        category: inferCategory(worker),
        credentialLevel: inferCredentialLevel(worker),
        emergencyAvailable: worker.emergencyAvailable ?? true,
        available24x7: lookupAvailable24x7(worker as unknown as Record<string, unknown>, lookup24x7),
        ratingAverage: worker.ratingAverage || 0,
        ratingCount: worker.ratingCount || 0,
        assignments: counts.find((row) => row._id === worker.id)?.total || 0,
        openContracts: open.find((row) => row._id === worker.id)?.total || 0,
      })
    }
  }

  let result = isDirectory ? enriched.filter((w) => w.category === 'mo' || w.category === 'nursing' || w.category === 'caretaker') : enriched
  if (filters?.category) result = result.filter((w) => w.category === filters.category)
  if (filters?.credentialLevel) result = result.filter((w) => w.credentialLevel === filters.credentialLevel)
  if (filters?.emergencyAvailable) result = result.filter((w) => w.emergencyAvailable)
  if (typeof filters?.available24x7 === 'boolean') {
    result = result.filter((w) => w.available24x7 === filters.available24x7)
  }
  if (filters?.skill?.trim()) {
    const skillLower = filters.skill.trim().toLowerCase()
    result = result.filter((w) => (w.skills || []).some((s) => s.toLowerCase().includes(skillLower)))
  }
  return result
}

export async function getWorker(hospitalId: string, id: string) {
  const [hospitalWorker, anyWorker, external] = await Promise.all([
    Workers.findOne({ hospitalId, id }, HIDE).lean<Worker>(),
    Workers.findOne({ id }, HIDE).lean<Worker>(),
    loadExternalWorkerRecords(),
  ])
  const lookup24x7 = build24x7Lookup(external.profiles, external.accounts)

  let worker: Worker | null = hospitalWorker || anyWorker
  if (!worker) {
    const profile = external.profiles.find((doc) => keysForDoc(doc).includes(id))
    const account = external.accounts.find((doc) => keysForDoc(doc).includes(id))
    if (profile || account) {
      worker = toWorkerFromExternal(profile || account!, account, hospitalId, lookup24x7)
    }
  }
  if (!worker) return null
  const [shifts, contracts] = await Promise.all([
    listShifts(hospitalId, { workerId: id }),
    listContracts(hospitalId, { workerId: id }),
  ])
  const attendance = { present: 0, late: 0, halfDay: 0, absent: 0 }
  for (const shift of shifts) {
    const status = shift.attendance?.status
    if (status === 'present') attendance.present += 1
    if (status === 'late') attendance.late += 1
    if (status === 'half_day') attendance.halfDay += 1
    if (status === 'absent') attendance.absent += 1
  }
  const reviews = await WorkerReviews.find({ workerId: id }, HIDE).sort({ createdAt: -1 }).lean<WorkerReview[]>()
  const mine = reviews.find((item) => item.hospitalId === hospitalId) || null
  return {
    ...worker,
    category: inferCategory(worker),
    credentialLevel: inferCredentialLevel(worker),
    emergencyAvailable: worker.emergencyAvailable ?? true,
    available24x7: lookupAvailable24x7(worker as unknown as Record<string, unknown>, lookup24x7),
    assignments: shifts.length,
    shifts: shifts.reverse(),
    contracts: contracts.items,
    attendance,
    ratingAverage: worker.ratingAverage || 0,
    ratingCount: worker.ratingCount || reviews.length,
    reviews,
    myReview: mine,
  }
}

async function syncWorkerRating(workerId: string) {
  const reviews = await WorkerReviews.find({ workerId }, HIDE).sort({ createdAt: -1 }).lean<WorkerReview[]>()
  const ratingCount = reviews.length
  const ratingAverage = ratingCount
    ? Math.round((reviews.reduce((sum, item) => sum + item.rating, 0) / ratingCount) * 10) / 10
    : 0
  await Workers.updateMany({ id: workerId }, { $set: { ratingAverage, ratingCount, reviews } })
  return { reviews, ratingAverage, ratingCount }
}

export async function upsertWorkerReview(hospitalId: string, workerId: string, input: { rating: number; comment: string; contractId?: string }) {
  const [hospital, worker] = await Promise.all([
    getHospital(hospitalId),
    Workers.findOne({ $or: [{ hospitalId, id: workerId }, { id: workerId }] }, HIDE).lean<Worker>(),
  ])
  if (!worker) throw httpError(404, 'Worker not found')
  const existing = await WorkerReviews.findOne({ hospitalId, workerId }, HIDE).lean<WorkerReview>()
  const now = nowIso()
  let contractTitle = existing?.contractTitle || ''
  if (input.contractId) {
    const contract = await Contracts.findOne({ hospitalId, id: input.contractId, workerId }, { title: 1, _id: 0 }).lean<{ title?: string }>()
    contractTitle = contract?.title || contractTitle
  }
  const review: WorkerReview = {
    id: existing?.id || uid(),
    workerId,
    hospitalId,
    hospitalName: hospital?.name || '',
    hospitalCity: hospital?.city || '',
    hospitalState: hospital?.state || '',
    hospitalCountry: hospital?.country || '',
    contractId: input.contractId || existing?.contractId,
    contractTitle,
    rating: input.rating,
    comment: input.comment.trim(),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  }
  await WorkerReviews.updateOne({ id: review.id }, { $set: review }, { upsert: true })
  const summary = await syncWorkerRating(workerId)
  changed(hospitalId, 'workers')
  return { review, ratingAverage: summary.ratingAverage, ratingCount: summary.ratingCount, reviews: summary.reviews }
}

export async function createTicket(hospitalId: string, subject: string, message: string) {
  const ticket = { id: uid(), hospitalId, subject, message, status: 'open' as const, createdAt: nowIso() }
  await Tickets.create(ticket)
  return ticket
}
