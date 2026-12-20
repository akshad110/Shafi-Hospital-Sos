import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { MapPin, Phone, Siren } from 'lucide-react'
import { createJob } from '../../services/api'
import { errorMessage, placeLabel, sosPlaces } from '../../lib/utils'
import { useRoleOptions } from '../../hooks/useCatalog'
import { useSession } from '../../app/session'
import { Button } from '../../components/ui/Button'
import { ChoiceSelect, DateInput, Field, TextArea, TextInput, TimeInput } from '../../components/ui/Field'
import { Modal } from '../../components/ui/Modal'

export interface PreferredStaff {
  id?: string
  name: string
  phone?: string
  available24x7?: boolean
}

export function QuickSosModal({
  open,
  onClose,
  defaultRole = 'Medical Officer (M.O.)',
  preferredStaff,
}: {
  open: boolean
  onClose: () => void
  defaultRole?: string
  preferredStaff?: PreferredStaff | null
}) {
  const { hospital } = useSession()
  const roles = useRoleOptions(hospital)
  const queryClient = useQueryClient()

  const makeBlank = () => ({
    role: defaultRole || roles[0] || 'Medical Officer (M.O.)',
    department: hospital.departments[0] || 'General Medicine',
    workersNeeded: '1',
    date: new Date().toISOString().slice(0, 10),
    startTime: '07:00',
    endTime: '19:00',
    skills: defaultRole.includes('M.O.') ? 'Emergency triage, ACLS' : defaultRole.includes('Care') ? 'Patient mobility, Ward support' : 'ACLS, Patient care',
    amount: defaultRole.includes('M.O.') ? '2500' : defaultRole.includes('Care') ? '800' : '1200',
    location: hospital.locations?.[0] || hospital.address,
    notes: preferredStaff
      ? `Direct urgent request for ${preferredStaff.name}${preferredStaff.phone ? ` (${preferredStaff.phone})` : ''}.`
      : '',
  })

  const [form, setForm] = useState(makeBlank)
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (open) {
      setForm(makeBlank())
      setDone(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultRole, preferredStaff?.name, preferredStaff?.phone])

  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }))

  const mutation = useMutation({
    mutationFn: () => {
      const baseDesc = preferredStaff
        ? `Urgent cover for ${form.role} requested for ${preferredStaff.name}${preferredStaff.phone ? ` (${preferredStaff.phone})` : ''}. Please confirm availability immediately.`
        : `Urgent cover for ${form.role} in ${form.department}. Workers can apply as soon as this request is posted.`
      const noteWords = form.notes.trim().split(/\s+/).filter(Boolean).length
      const description = noteWords >= 10 ? form.notes.trim() : `${baseDesc}${form.notes.trim() ? ` ${form.notes.trim()}` : ''}`
      return createJob({
        title: preferredStaff ? `Urgent ${form.role} — ${preferredStaff.name}` : `Urgent ${form.role}`,
        department: form.department,
        role: form.role,
        description: description.slice(0, 480),
        qualifications: [form.role],
        experience: 'Relevant clinical experience',
        skills: form.skills.split(',').map((item) => item.trim()).filter(Boolean),
        certifications: [],
        requiredDocuments: [],
        workersNeeded: Number(form.workersNeeded),
        date: form.date,
        startTime: form.startTime,
        endTime: form.endTime,
        shiftType: Number(form.startTime.slice(0, 2)) >= 19 || Number(form.startTime.slice(0, 2)) < 6 ? 'night' : 'day',
        location: form.location,
        amount: Number(form.amount),
        currency: 'INR',
        paymentUnit: 'shift',
        payRules: {
          presentPay: Number(form.amount),
          lateAllowed: true,
          lateDeduction: Math.round(Number(form.amount) * 0.1),
          halfDayAllowed: true,
          halfDayPay: Math.round(Number(form.amount) / 2),
          absentAllowed: true,
          absentPay: 0,
        },
        notes: form.notes,
        urgent: true,
        targetWorkerId: preferredStaff?.id,
        targetWorkerName: preferredStaff?.name,
        status: 'approved',
      })
    },
    onSuccess: async () => {
      setDone(true)
      await Promise.all(['jobs', 'notifications', 'session'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })))
    },
  })

  function close() {
    setDone(false)
    mutation.reset()
    onClose()
  }

  return (
    <Modal
      open={open}
      title={preferredStaff ? `Send job request · ${preferredStaff.name}` : 'Urgent SOS'}
      description={
        preferredStaff
          ? `Send this ${form.role} request to ${preferredStaff.name} so they can apply and join.`
          : 'Tell us who and when. You confirm the person from Applications.'
      }
      onClose={close}
    >
      {done ? (
        <div className="text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-success-soft text-success"><Siren className="h-5 w-5" /></span>
          <h3 className="mt-3 text-[17px] font-semibold text-ink">Urgent SOS request sent</h3>
          <p className="mt-1 text-sm text-muted">
            {preferredStaff
              ? `Your ${form.role} request has been sent to ${preferredStaff.name}. They can now apply and join.`
              : 'Workers can see it now. Review applicants from Applications.'}
          </p>
          {preferredStaff?.available24x7 && preferredStaff?.phone && (
            <a
              href={`tel:${preferredStaff.phone.replace(/\s/g, '')}`}
              className="mt-4 inline-flex items-center gap-2 rounded-xl border border-brand/30 bg-mint px-4 py-2 text-sm font-semibold text-brand-deep hover:bg-mint/80"
            >
              <Phone className="h-4 w-4" /> Call {preferredStaff.phone}
            </a>
          )}
          <Button className="mt-5 w-full" onClick={close}>Done</Button>
        </div>
      ) : (
        <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); mutation.mutate() }}>
          {preferredStaff && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-brand/25 bg-mint/50 px-3.5 py-2.5 text-sm">
              <div className="min-w-0">
                <p className="font-semibold text-ink">{preferredStaff.name}</p>
                {preferredStaff.available24x7 && preferredStaff.phone && (
                  <p className="text-xs text-muted">{preferredStaff.phone} · 24/7 Available</p>
                )}
              </div>
              {preferredStaff.available24x7 && preferredStaff.phone && (
                <a
                  href={`tel:${preferredStaff.phone.replace(/\s/g, '')}`}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-brand-deep ring-1 ring-line hover:ring-brand"
                >
                  <Phone className="h-3.5 w-3.5" /> Call
                </a>
              )}
            </div>
          )}
          <Field label="Who do you need?">
            <ChoiceSelect required value={form.role} onChange={(value) => set('role', value)} options={roles} otherLabel="Other role" otherPlaceholder="Type the role" />
          </Field>
          <Field label="Department">
            <ChoiceSelect required value={form.department} onChange={(value) => set('department', value)} options={hospital.departments} otherLabel="Other department" otherPlaceholder="Type the department" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="How many"><TextInput type="number" min={1} max={50} required value={form.workersNeeded} onChange={(event) => set('workersNeeded', event.target.value)} /></Field>
            <Field label="Pay (₹)"><TextInput type="number" min={1} required value={form.amount} onChange={(event) => set('amount', event.target.value)} /></Field>
          </div>
          <Field label="Start date"><DateInput required min={new Date().toISOString().slice(0, 10)} value={form.date} onChange={(event) => set('date', event.target.value)} /></Field>
          <div>
            <p className="mb-1.5 text-[13px] font-semibold text-ink">Hours each day</p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="From"><TimeInput required value={form.startTime} onChange={(event) => set('startTime', event.target.value)} /></Field>
              <Field label="To"><TimeInput required value={form.endTime} onChange={(event) => set('endTime', event.target.value)} /></Field>
            </div>
          </div>
          <Field label="Emergency location">
            <ChoiceSelect
              required
              value={form.location}
              onChange={(value) => set('location', value)}
              options={sosPlaces(hospital)}
              otherLabel="Other location"
              otherPlaceholder="Ward, floor or campus"
            />
          </Field>
          <Field label="Notes (optional)">
            <TextArea rows={2} value={form.notes} onChange={(event) => set('notes', event.target.value)} placeholder="Ward details, reporting instructions..." />
          </Field>
          {form.location.trim() && (
            <div className="rounded-xl border border-sos/20 bg-sos-soft/70 px-3.5 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-sos">Emergency</p>
              <p className="mt-1.5 flex items-start gap-2 text-sm font-medium text-ink">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-sos" />
                <span className="min-w-0 break-words">{form.location}{placeLabel(hospital) ? ` · ${placeLabel(hospital)}` : ''}</span>
              </p>
            </div>
          )}
          {mutation.isError && <p className="text-sm font-medium text-danger">{errorMessage(mutation.error)}</p>}
          <Button type="submit" variant="sos" className="w-full" disabled={mutation.isPending}>{mutation.isPending ? 'Sending…' : 'Send SOS request'}</Button>
        </form>
      )}
    </Modal>
  )
}
