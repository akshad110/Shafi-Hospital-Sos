import { Router, type Response } from 'express'
import { z } from 'zod'
import { getCatalog } from '../catalog.js'
import { asyncHandler, type AuthedRequest } from '../http.js'
import { getHospital, updateHospital } from '../services/accounts.js'
import { confirmApplication, getApplication, getApplicationFile, listApplications, offerApplication, rejectApplication, requestDocuments, reviewApplicationDocument, shortlistApplication } from '../services/applications.js'
import { changePlan, getSubscription, listBilling } from '../services/billing.js'
import { cancelJob, createJob, getJob, listJobs, submitJob, updateJob, type JobInput } from '../services/jobs.js'
import { addShiftNote, createTicket, getShift, getWorker, listShifts, listWorkers, upsertWorkerReview } from '../services/workforce.js'

export const hospitalRouter = Router()

const jobFields = z.object({
  title: z.string().min(3, 'Add a job title'),
  department: z.string().trim().min(2, 'Choose a department'),
  role: z.string().trim().min(2, 'Choose a role'),
  description: z.string().trim().superRefine((value, ctx) => {
    const words = value ? value.split(/\s+/).filter(Boolean).length : 0
    if (!value) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Describe what they will do in this role.' })
      return
    }
    if (words < 10) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Write at least 10 words so staff understand the work. You have ${words}.` })
    if (words > 80) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Please keep this to 80 words or fewer. You have ${words}.` })
  }),
  qualifications: z.array(z.string()).min(1, 'Add at least one qualification'),
  experience: z.string().min(1, 'Add experience'),
  skills: z.array(z.string()).min(1, 'Add at least one skill'),
  certifications: z.array(z.string()),
  requiredDocuments: z.array(z.object({
    id: z.string().min(1),
    name: z.string().trim().min(2).max(80),
    instruction: z.string().optional(),
  })).optional().default([]),
  workersNeeded: z.number().int().min(1).max(50),
  date: z.string().min(8, 'Choose a date'),
  endDate: z.string().min(8, 'Choose an end date').optional(),
  startTime: z.string().min(4, 'Add a start time'),
  endTime: z.string().min(4, 'Add an end time'),
  shiftType: z.enum(['day', 'night', 'rotating']),
  location: z.string().min(2, 'Add a location'),
  amount: z.number().positive('Enter compensation'),
  currency: z.literal('INR'),
  paymentUnit: z.enum(['hourly', 'shift', 'daily']),
  payRules: z.object({
    presentPay: z.number().min(0),
    lateAllowed: z.boolean(),
    lateDeduction: z.number().min(0),
    halfDayAllowed: z.boolean(),
    halfDayPay: z.number().min(0),
    absentAllowed: z.boolean(),
    absentPay: z.number().min(0).optional().default(0),
  }).optional(),
  notes: z.string().optional().default(''),
  urgent: z.boolean().default(false),
  targetWorkerId: z.string().trim().optional(),
  targetWorkerName: z.string().trim().optional(),
  status: z.enum(['draft', 'pending_review', 'approved']).optional(),
})

const jobSchema = jobFields.refine((value) => !value.endDate || value.endDate >= value.date, {
  message: 'End date cannot be before the start date.',
  path: ['endDate'],
})

const pageQuery = {
  page: z.coerce.number().optional(),
  limit: z.coerce.number().optional(),
}

export function hospitalId(req: AuthedRequest) {
  return req.hospitalId!
}

export function found<T>(res: Response, value: T | null | undefined, key: string, missing: string) {
  if (!value) {
    res.status(404).json({ message: missing })
    return
  }
  res.json({ [key]: value })
}

hospitalRouter.get('/catalog', asyncHandler(async (_req, res) => {
  res.json({ catalog: await getCatalog() })
}))

hospitalRouter.get('/hospitals/me', asyncHandler(async (req, res) => {
  res.json({ hospital: await getHospital(hospitalId(req)) })
}))

hospitalRouter.patch('/hospitals/me', asyncHandler(async (req, res) => {
  const body = z.object({
    name: z.string().min(2).optional(),
    phone: z.string().min(8).optional(),
    city: z.string().min(2).optional(),
    state: z.string().min(2).optional(),
    country: z.string().min(2).optional(),
    address: z.string().min(5).optional(),
    socialLink: z.string().trim().optional(),
    departments: z.array(z.string().min(2)).optional(),
    locations: z.array(z.string().trim().min(2).max(80)).max(20).optional(),
    representative: z.string().optional(),
    representativeRole: z.string().optional(),
    notifications: z.object({
      applications: z.boolean(),
      reviews: z.boolean(),
      shifts: z.boolean(),
      payroll: z.boolean(),
      billing: z.boolean(),
    }).optional(),
  }).parse(req.body)
  res.json({ hospital: await updateHospital(hospitalId(req), body) })
}))

hospitalRouter.get('/hospital/jobs', asyncHandler(async (req, res) => {
  const query = z.object({
    q: z.string().optional(),
    status: z.string().optional(),
    urgent: z.string().optional(),
    role: z.string().optional(),
    department: z.string().optional(),
    shiftType: z.string().optional(),
    ...pageQuery,
  }).parse(req.query)
  res.json(await listJobs(hospitalId(req), query))
}))

hospitalRouter.get('/jobs/:jobId', asyncHandler(async (req, res) => {
  found(res, await getJob(hospitalId(req), req.params.jobId), 'job', 'Request not found')
}))

hospitalRouter.post('/jobs', asyncHandler(async (req, res) => {
  const body = jobSchema.parse(req.body) as JobInput
  res.status(201).json({ job: await createJob(hospitalId(req), body) })
}))

hospitalRouter.patch('/jobs/:jobId', asyncHandler(async (req, res) => {
  const body = jobFields.partial().parse(req.body)
  found(res, await updateJob(hospitalId(req), req.params.jobId, body), 'job', 'Request not found')
}))

hospitalRouter.post('/jobs/:jobId/submit', asyncHandler(async (req, res) => {
  found(res, await submitJob(hospitalId(req), req.params.jobId), 'job', 'Request not found')
}))

hospitalRouter.post('/jobs/:jobId/cancel', asyncHandler(async (req, res) => {
  found(res, await cancelJob(hospitalId(req), req.params.jobId), 'job', 'Request not found')
}))

hospitalRouter.get('/hospital/applications', asyncHandler(async (req, res) => {
  const query = z.object({ q: z.string().optional(), status: z.string().optional(), ...pageQuery }).parse(req.query)
  res.json(await listApplications(hospitalId(req), query))
}))

hospitalRouter.get('/applications/:applicationId', asyncHandler(async (req, res) => {
  found(res, await getApplication(hospitalId(req), req.params.applicationId), 'application', 'Application not found')
}))

hospitalRouter.get('/applications/:applicationId/files/:fileId', asyncHandler(async (req, res) => {
  const file = await getApplicationFile(
    hospitalId(req),
    req.params.applicationId,
    req.params.fileId,
    typeof req.query.label === 'string' ? req.query.label : undefined,
    typeof req.query.fileName === 'string' ? req.query.fileName : undefined,
  )
  const contentType = file.contentType && file.contentType !== 'application/octet-stream'
    ? file.contentType
    : 'image/jpeg'
  res.setHeader('Content-Type', contentType)
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(file.fileName)}"`)
  res.setHeader('Cache-Control', 'private, max-age=120')
  res.send(file.data)
}))

hospitalRouter.post('/applications/:applicationId/shortlist', asyncHandler(async (req, res) => {
  found(res, await shortlistApplication(hospitalId(req), req.params.applicationId), 'application', 'Application not found')
}))

hospitalRouter.post('/applications/:applicationId/offer', asyncHandler(async (req, res) => {
  found(res, await offerApplication(hospitalId(req), req.params.applicationId), 'application', 'Application not found')
}))

hospitalRouter.post('/applications/:applicationId/confirm', asyncHandler(async (req, res) => {
  found(res, await confirmApplication(hospitalId(req), req.params.applicationId), 'application', 'Application not found')
}))

hospitalRouter.post('/applications/:applicationId/reject', asyncHandler(async (req, res) => {
  const body = z.object({
    reason: z.string().trim().min(4, 'Add a reason for declining'),
  }).parse(req.body)
  found(res, await rejectApplication(hospitalId(req), req.params.applicationId, body.reason), 'application', 'Application not found')
}))

hospitalRouter.post('/applications/:applicationId/request-documents', asyncHandler(async (req, res) => {
  const body = z.object({
    code: z.string().min(2),
    dueBy: z.string().min(8, 'Choose a due date'),
    label: z.string().trim().max(80).optional(),
  }).parse(req.body)
  found(res, await requestDocuments(hospitalId(req), req.params.applicationId, body.code, body.dueBy, body.label), 'application', 'Application not found')
}))

hospitalRouter.post('/applications/:applicationId/documents/review', asyncHandler(async (req, res) => {
  const body = z.object({
    label: z.string().trim().min(2, 'Choose a document'),
    status: z.enum(['verified', 'rejected']),
    reasonCode: z.string().optional(),
    reason: z.string().trim().max(160).optional(),
  }).parse(req.body)
  found(res, await reviewApplicationDocument(hospitalId(req), req.params.applicationId, body), 'application', 'Application not found')
}))

hospitalRouter.get('/hospital/shifts', asyncHandler(async (req, res) => {
  const query = z.object({ status: z.string().optional(), department: z.string().optional(), date: z.string().optional() }).parse(req.query)
  res.json({ items: await listShifts(hospitalId(req), query) })
}))

hospitalRouter.get('/hospital/shifts/:shiftId', asyncHandler(async (req, res) => {
  found(res, await getShift(hospitalId(req), req.params.shiftId), 'shift', 'Shift not found')
}))

hospitalRouter.post('/hospital/shifts/:shiftId/notes', asyncHandler(async (req, res) => {
  const body = z.object({ message: z.string().trim().min(2, 'Write a short note') }).parse(req.body)
  found(res, await addShiftNote(hospitalId(req), req.params.shiftId, body.message), 'shift', 'Shift not found')
}))

hospitalRouter.get('/hospital/workers', asyncHandler(async (req, res) => {
  const query = z.object({
    q: z.string().optional(),
    scope: z.enum(['hospital', 'directory']).optional(),
    category: z.enum(['mo', 'nursing', 'caretaker']).optional(),
    credentialLevel: z.enum(['intern', 'certified']).optional(),
    emergencyAvailable: z.string().optional(),
    available24x7: z.enum(['true', 'false']).optional(),
    skill: z.string().optional(),
  }).parse(req.query)
  res.json({
    items: await listWorkers(hospitalId(req), query.q, {
      scope: query.scope,
      category: query.category,
      credentialLevel: query.credentialLevel,
      emergencyAvailable: query.emergencyAvailable === '1' || query.emergencyAvailable === 'true',
      available24x7:
        query.available24x7 === 'true' ? true : query.available24x7 === 'false' ? false : undefined,
      skill: query.skill,
    }),
  })
}))

hospitalRouter.get('/hospital/workers/:workerId', asyncHandler(async (req, res) => {
  found(res, await getWorker(hospitalId(req), req.params.workerId), 'worker', 'Worker not found')
}))

hospitalRouter.post('/hospital/workers/:workerId/reviews', asyncHandler(async (req, res) => {
  const body = z.object({
    rating: z.coerce.number().int().min(1, 'Choose a rating').max(5),
    comment: z.string().trim().max(500).optional().default(''),
    contractId: z.string().optional(),
  }).parse(req.body)
  res.json(await upsertWorkerReview(hospitalId(req), req.params.workerId, body))
}))

hospitalRouter.get('/hospital/workers/:workerId/documents', asyncHandler(async (req, res) => {
  const person = await getWorker(hospitalId(req), req.params.workerId)
  if (!person) {
    res.status(404).json({ message: 'Worker not found' })
    return
  }
  res.json({
    documents: {
      qualifications: person.qualifications || [],
      certifications: person.certifications || [],
      skills: person.skills || [],
      credentialExpiry: person.credentialExpiry || '',
      files: person.documents || [],
    },
  })
}))

hospitalRouter.get('/hospital/subscription', asyncHandler(async (req, res) => {
  res.json(await getSubscription(hospitalId(req)))
}))

hospitalRouter.post('/subscriptions/change', asyncHandler(async (req, res) => {
  const body = z.object({ plan: z.enum(['starter', 'professional', 'enterprise']) }).parse(req.body)
  res.json({ subscription: await changePlan(hospitalId(req), body.plan) })
}))

hospitalRouter.get('/hospital/billing', asyncHandler(async (req, res) => {
  res.json(await listBilling(hospitalId(req)))
}))

hospitalRouter.post('/support', asyncHandler(async (req, res) => {
  const body = z.object({
    subject: z.string().trim().min(3, 'Add a subject'),
    message: z.string().trim().min(10, 'Describe what you need'),
  }).parse(req.body)
  res.status(201).json({ ticket: await createTicket(hospitalId(req), body.subject, body.message) })
}))
