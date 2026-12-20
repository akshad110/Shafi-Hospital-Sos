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

const AUTH_ROLES = new Set(['worker', 'user', 'staff', 'member', 'hospital', 'admin'])

function toStringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'object' && item !== null ? String((item as Record<string, unknown>).name || (item as Record<string, unknown>).label || '') : String(item || '')))
      .map((s) => s.trim())
      .filter(Boolean)
  }
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  }
  return []
}

function matchCategoryText(text: string): 'mo' | 'nursing' | 'caretaker' | undefined {
  const clean = text.toLowerCase().trim()
  if (!clean || AUTH_ROLES.has(clean)) return undefined
  if (clean === 'mo' || /\bm\.?o\.?\b|medical\s*officer/.test(clean)) return 'mo'
  if (clean === 'nursing' || /nursing\s*staff|\bnurse\b|\bnursing\b/.test(clean)) return 'nursing'
  if (clean === 'caretaker' || /care\s*taker|caretaker|caregiver/.test(clean)) return 'caretaker'
  return undefined
}

function inferCategory(worker: Worker, extraTexts: string[] = []): 'mo' | 'nursing' | 'caretaker' | undefined {
  if (worker.category === 'mo' || worker.category === 'nursing' || worker.category === 'caretaker') {
    return worker.category
  }
  const candidates = [worker.category || '', worker.role || '', ...extraTexts]
  for (const text of candidates) {
    const matched = matchCategoryText(String(text || ''))
    if (matched) return matched
  }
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
  for (const field of ['id', 'workerId', 'userId', 'accountId', 'user', 'uid', '_id']) {
    const value = doc[field]
    if (value != null && typeof value !== 'object' && String(value).trim()) {
      keys.push(String(value).trim())
    } else if (value != null && typeof value === 'object' && typeof (value as { toHexString?: () => string }).toHexString === 'function') {
      keys.push((value as { toHexString: () => string }).toHexString())
    }
  }
  const phone = normalizePhone(doc.phone || doc.mobile || doc.phoneNumber || doc.contactNumber)
  if (phone.length >= 8) keys.push(`tel:${phone}`)
  const email = String(doc.email || '').trim().toLowerCase()
  if (email) keys.push(`mail:${email}`)
  return keys
}

async function loadExternalWorkerRecords() {
  const db = mongoose.connection.db
  if (!db) return { profiles: [] as Record<string, unknown>[], accounts: [] as Record<string, unknown>[] }

  let collectionNames: string[] = []
  try {
    collectionNames = (await db.listCollections().toArray()).map((c) => c.name)
  } catch {
    collectionNames = ['workerprofiles', 'workerAccounts', 'workeraccounts']
  }

  const profileColNames = collectionNames.filter((name) =>
    ['workerprofiles', 'worker_profiles'].includes(name.toLowerCase()),
  )
  const accountColNames = collectionNames.filter((name) =>
    ['workeraccounts', 'worker_accounts'].includes(name.toLowerCase()),
  )

  const safeFindAll = async (names: string[]) => {
    const out: Record<string, unknown>[] = []
    for (const name of names) {
      try {
        const docs = (await db.collection(name).find({}).toArray()) as Record<string, unknown>[]
        out.push(...docs)
      } catch {
        /* ignore missing collection */
      }
    }
    return out
  }

  const [profiles, accounts] = await Promise.all([
    safeFindAll(profileColNames.length ? profileColNames : ['workerprofiles']),
    safeFindAll(accountColNames.length ? accountColNames : ['workerAccounts', 'workeraccounts']),
  ])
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

function pickClinicalRole(profile: Record<string, unknown>, account?: Record<string, unknown>) {
  // Highest priority: `healthcareRole` field from worker app registration (workerprofiles / workerAccounts)
  const primaryHealthcareRole = String(profile.healthcareRole || account?.healthcareRole || '').trim()
  if (primaryHealthcareRole && !AUTH_ROLES.has(primaryHealthcareRole.toLowerCase())) {
    return {
      role: primaryHealthcareRole,
      category: matchCategoryText(primaryHealthcareRole),
      extraTexts: [primaryHealthcareRole],
    }
  }

  const roleFields = [
    profile.role,
    profile.primaryRole,
    profile.jobRole,
    profile.staffRole,
    profile.workerRole,
    profile.category,
    profile.workerCategory,
    profile.staffCategory,
    profile.specialty,
    profile.specialization,
    profile.profession,
    profile.designation,
    profile.department,
    profile.title,
    ...toStringList(profile.roles),
    ...toStringList(profile.categories),
    account?.primaryRole,
    account?.jobRole,
    account?.staffRole,
    account?.workerRole,
    account?.category,
    account?.workerCategory,
    account?.staffCategory,
    account?.specialty,
    account?.specialization,
    account?.profession,
    account?.designation,
    account?.department,
    account?.role,
    ...toStringList(account?.roles),
    ...toStringList(account?.categories),
  ]
  const strings = roleFields
    .map((v) => String(v || '').trim())
    .filter((v) => v && !AUTH_ROLES.has(v.toLowerCase()))

  // Prefer a value that explicitly matches one of the 3 target categories
  const matched = strings.find((v) => Boolean(matchCategoryText(v)))
  return {
    role: matched || strings[0] || '',
    category: matched ? matchCategoryText(matched) : undefined,
    extraTexts: strings,
  }
}

function toWorkerFromExternal(
  profile: Record<string, unknown>,
  account: Record<string, unknown> | undefined,
  hospitalId: string,
  lookup: Map<string, boolean>,
): Worker {
  const id = String(profile.id || profile.workerId || profile.userId || profile._id || account?.id || account?._id || '')
  const joinedName = `${profile.firstName || account?.firstName || ''} ${profile.lastName || account?.lastName || ''}`.trim()
  const name = String(
    profile.name ||
      profile.fullName ||
      account?.name ||
      account?.fullName ||
      joinedName ||
      profile.displayName ||
      account?.displayName ||
      'Registered Worker',
  ).trim()
  const phone = String(
    profile.phone ||
      profile.mobile ||
      profile.phoneNumber ||
      profile.contactNumber ||
      account?.phone ||
      account?.mobile ||
      account?.phoneNumber ||
      account?.contactNumber ||
      '',
  ).trim()
  const { role, category: exactCategory, extraTexts } = pickClinicalRole(profile, account)
  const rawCategory = String(
    profile.category || profile.workerCategory || profile.staffCategory || account?.category || account?.workerCategory || account?.staffCategory || '',
  ).trim()
  const expYears = profile.experienceYears ?? profile.yearsOfExperience ?? account?.experienceYears
  const experience = String(
    profile.experience ||
      account?.experience ||
      (expYears != null && String(expYears).trim() !== '' ? `${expYears} years` : 'Experience on profile'),
  )
  const is24x7 = lookupAvailable24x7({ ...account, ...profile }, lookup)
  const raw: Worker = {
    id,
    hospitalId,
    name,
    phone,
    role,
    category: (exactCategory || rawCategory || undefined) as Worker['category'],
    credentialLevel: (profile.credentialLevel || account?.credentialLevel) as Worker['credentialLevel'] | undefined,
    emergencyAvailable: typeof profile.emergencyAvailable === 'boolean' ? profile.emergencyAvailable : true,
    available24x7: is24x7,
    qualifications: toStringList(profile.qualifications || profile.qualification || profile.education || account?.qualifications),
    certifications: toStringList(profile.certifications || profile.certificates || profile.licenses || account?.certifications),
    skills: toStringList(profile.skills || profile.specialties || profile.expertise || account?.skills),
    experience,
    verified: Boolean(profile.verified ?? account?.verified ?? profile.isVerified ?? account?.isVerified ?? false),
    city: String(profile.city || account?.city || profile.location || account?.location || '').trim(),
    credentialExpiry: String(profile.credentialExpiry || ''),
    availability: String(profile.availability || (is24x7 ? '24×7 Available' : 'Scheduled hours')),
    ratingAverage: Number(profile.ratingAverage || 0),
    ratingCount: Number(profile.ratingCount || 0),
  }
  const hasHealthcareRole = Boolean(String(profile.healthcareRole || account?.healthcareRole || '').trim())
  return {
    ...raw,
    category: hasHealthcareRole ? exactCategory : inferCategory(raw, extraTexts),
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
