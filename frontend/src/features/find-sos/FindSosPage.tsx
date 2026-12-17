import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, MapPin, Plus, Siren, Users } from 'lucide-react'
import { cancelJob, jobs, submitJob } from '../../services/api'
import { cn, dayRange, errorMessage, money, placeLabel, unitLabel } from '../../lib/utils'
import { useRoleOptions } from '../../hooks/useCatalog'
import type { Job } from '../../types/domain'
import { useSession } from '../../app/session'
import { useDebounced } from '../../hooks/useDebounced'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { Badge } from '../../components/ui/Badge'
import { Button, buttonClass } from '../../components/ui/Button'
import { Card, rowClass } from '../../components/ui/Card'
import { Chip } from '../../components/ui/Chip'
import { SearchInput, Select } from '../../components/ui/Field'
import { Modal } from '../../components/ui/Modal'
import { PageHeader } from '../../components/ui/PageHeader'
import { EmptyState, ErrorState, Skeleton } from '../../components/ui/States'
import { QuickSosModal } from '../staff-flow/QuickSosModal'

const STATUS_FILTERS = [
  { value: '', label: 'All' },
  { value: 'approved', label: 'Open' },
  { value: 'draft', label: 'Drafts' },
]

export default function FindSosPage() {
  const { hospital } = useSession()
  const roles = useRoleOptions(hospital)
  const wide = useMediaQuery('(min-width: 1280px)')
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState('')
  const [role, setRole] = useState('')
  const [department, setDepartment] = useState('')
  const [shiftType, setShiftType] = useState('')
  const term = useDebounced(q)
  const status = params.get('status') || ''
  const urgent = params.get('urgent') === '1'

  const query = useQuery({
    queryKey: ['jobs', { term, role, department, shiftType, urgent, status }],
    queryFn: () => jobs({ q: term || undefined, role: role || undefined, department: department || undefined, shiftType: shiftType || undefined, urgent: urgent || undefined, status: status || undefined, limit: 30 }),
    placeholderData: keepPreviousData,
  })

  function update(key: string, value?: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  const items = query.data?.items || []
  const selectedId = params.get('id')
  const chosen = items.find((job) => job.id === selectedId) || (wide ? items[0] : undefined)
  const filtersOn = Boolean(q || role || department || shiftType || status || urgent)

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Requests"
        title="Your requests"
        description="Ask for staff. You review and confirm who is hired."
        actions={
          <>
            <Link to="/staff-flow?mode=urgent" className={buttonClass('sos')}><Siren className="h-4 w-4" /> Need staff now</Link>
            <Link to="/staff-flow?mode=request" className={buttonClass('primary')}><Plus className="h-4 w-4" /> New request</Link>
          </>
        }
      />

      <Card className="p-3 md:p-4">
        <SearchInput value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search by title, ward or location" aria-label="Search requests" />
        <div className="mt-3 hidden gap-3 md:grid md:grid-cols-3">
          <Select value={role} onChange={(event) => setRole(event.target.value)} aria-label="Role">
            <option value="">All roles</option>
            {roles.map((item) => <option key={item}>{item}</option>)}
          </Select>
          <Select value={department} onChange={(event) => setDepartment(event.target.value)} aria-label="Department">
            <option value="">All departments</option>
            {hospital.departments.map((item) => <option key={item}>{item}</option>)}
          </Select>
          <Select value={shiftType} onChange={(event) => setShiftType(event.target.value)} aria-label="Shift type">
            <option value="">Any shift</option>
            <option value="day">Day</option>
            <option value="night">Night</option>
            <option value="rotating">Rotating</option>
          </Select>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {STATUS_FILTERS.map((item) => (
            <Chip key={item.value || 'all'} active={status === item.value} onClick={() => update('status', item.value)}>{item.label}</Chip>
          ))}
          <Chip tone="sos" active={urgent} onClick={() => update('urgent', urgent ? '' : '1')}>Urgent</Chip>
          {filtersOn && (
            <button type="button" className="ml-auto shrink-0 px-2 text-xs font-semibold text-action hover:text-navy" onClick={() => { setQ(''); setRole(''); setDepartment(''); setShiftType(''); setParams({}, { replace: true }) }}>
              Clear
            </button>
          )}
        </div>
      </Card>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card className="min-w-0 overflow-hidden">
          <div className="flex items-center justify-between border-b border-line px-4 py-3 text-sm md:px-5">
            <span className="font-semibold text-ink">{query.data?.total ?? 0} requests</span>
            {query.isFetching && <span className="text-xs text-muted">Updating…</span>}
          </div>
          {query.isLoading && <div className="space-y-3 p-4">{[0, 1, 2].map((key) => <Skeleton key={key} className="h-20" />)}</div>}
          {query.isError && <div className="p-4"><ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} /></div>}
          {query.data && items.length === 0 && (
            <EmptyState title="No requests yet" body="Ask for staff to get started." action={<Link to="/staff-flow?mode=request" className={buttonClass('outline', 'sm')}>New request</Link>} />
          )}
          <ul className="divide-y divide-line">
            {items.map((job) => (
              <li key={job.id}>
                <JobRow job={job} active={chosen?.id === job.id} onSelect={() => update('id', job.id)} />
              </li>
            ))}
          </ul>
        </Card>

        {wide && (
          <aside className="sticky top-24 self-start">
            {chosen ? <RequestDetail job={chosen} /> : <Card className="p-6 text-sm text-muted">Select a request to see its brief.</Card>}
          </aside>
        )}
      </div>

      {!wide && (
        <Modal open={Boolean(chosen)} title="Request details" onClose={() => update('id')}>
          {chosen && <RequestDetail job={chosen} bare />}
        </Modal>
      )}
      <QuickSosModal open={params.get('compose') === '1'} onClose={() => update('compose')} />
    </div>
  )
}

function JobRow({ job, active, onSelect }: { job: Job; active: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={active}
      className={cn('group flex w-full min-w-0 items-start gap-3 px-3 py-3.5 text-left sm:gap-4 sm:px-4 sm:py-4 md:px-5', active ? 'bg-mint/60 shadow-[inset_3px_0_0_#0B9685]' : rowClass)}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className={cn('text-[15px] font-semibold sm:text-base', active ? 'text-brand-deep' : 'text-ink group-hover:text-brand-deep')}>{job.title}</h3>
          {job.urgent && <Badge status="urgent">Urgent</Badge>}
          <Badge status={job.status} />
        </div>
        <p className="mt-1 text-sm text-muted">{job.role} · {job.department}</p>
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" />{dayRange(job.date, job.endDate)} · {job.startTime}–{job.endTime}</span>
          <span className={cn('inline-flex items-center gap-1', job.urgent && 'font-medium text-sos')}>
            <MapPin className="h-3.5 w-3.5" />
            {job.urgent ? `Emergency · ${job.location}` : job.location}
          </span>
          <span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5" />{job.workersNeeded} needed</span>
        </p>
      </div>
      <div className="shrink-0 text-right">
        <p className="font-semibold text-ink">{money(job.amount)}</p>
        <p className="text-xs text-muted">{unitLabel(job.paymentUnit).replace('/', 'per ')}</p>
      </div>
    </button>
  )
}

function RequestDetail({ job, bare }: { job: Job; bare?: boolean }) {
  const queryClient = useQueryClient()
  const [confirmCancel, setConfirmCancel] = useState(false)
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: ['jobs'] }), queryClient.invalidateQueries({ queryKey: ['notifications'] })])
  const cancel = useMutation({ mutationFn: () => cancelJob(job.id), onSuccess: () => { setConfirmCancel(false); return refresh() } })
  const submit = useMutation({ mutationFn: () => submitJob(job.id), onSuccess: refresh })
  const editable = job.status !== 'cancelled' && job.status !== 'filled'

  const body = (
    <>
      <div className="flex flex-wrap gap-2">
        <Badge status={job.status} />
        {job.urgent && <Badge status="urgent">Urgent</Badge>}
      </div>
      <h2 className="mt-3 text-lg font-semibold text-ink">{job.title}</h2>
      <p className="mt-1 text-sm text-muted">{job.role} · {job.department}</p>
      <p className="mt-3 text-sm leading-6 text-ink">{job.description}</p>

      {job.urgent && (
        <div className="mt-4 rounded-xl border border-sos/20 bg-sos-soft/70 px-3.5 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-sos">Emergency</p>
          <p className="mt-1.5 flex items-start gap-2 text-sm font-medium text-ink">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-sos" />
            <span className="min-w-0 break-words">{job.location}{placeLabel(job) ? ` · ${placeLabel(job)}` : ''}</span>
          </p>
        </div>
      )}

      <dl className="mt-4 divide-y divide-line rounded-xl border border-line text-sm">
        <Row label="When" value={`${dayRange(job.date, job.endDate)} · ${job.startTime}–${job.endTime}`} />
        {!job.urgent && <Row label="Where" value={job.location} />}
        <Row label="People" value={`${job.workersNeeded}`} />
        <Row label="Pay" value={`${money(job.amount)}${unitLabel(job.paymentUnit)}`} />
        {job.payRules && (
          <>
            <Row label="Present" value={money(job.payRules.presentPay)} />
            <Row label="Late" value={job.payRules.lateAllowed ? `${money(Math.max(0, job.payRules.presentPay - job.payRules.lateDeduction))} (cut ${money(job.payRules.lateDeduction)})` : 'Not allowed'} />
            <Row label="Half day" value={job.payRules.halfDayAllowed ? money(job.payRules.halfDayPay) : 'Not allowed'} />
            <Row label="Absent" value={job.payRules.absentAllowed ? money(0) : 'Not allowed'} />
          </>
        )}
        <Row label="Skills" value={job.skills.join(', ') || '—'} />
        <Row label="Experience" value={job.experience} />
      </dl>
      {(job.requiredDocuments || []).length > 0 && (
        <div className="mt-3 rounded-xl border border-line px-3.5 py-3">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">Documents they must upload</p>
          <ul className="mt-2 space-y-1.5">
            {job.requiredDocuments!.map((item) => (
              <li key={item.id} className="text-sm text-ink">
                {item.name}
                <span className="block text-xs text-muted">Original photo or PDF</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {job.notes && <p className="mt-3 rounded-xl bg-canvas px-3 py-2.5 text-xs leading-5 text-muted">{job.notes}</p>}

      {(cancel.isError || submit.isError) && <p className="mt-3 text-sm font-medium text-danger">{errorMessage(cancel.error || submit.error)}</p>}

      {editable && (
        <div className="mt-5 space-y-2">
          {(job.status === 'draft' || job.status === 'rejected') && (
            <Button className="w-full" disabled={submit.isPending} onClick={() => submit.mutate()}>{submit.isPending ? 'Posting…' : 'Post request'}</Button>
          )}
          {confirmCancel ? (
            <div className="rounded-xl border border-danger/25 bg-danger-soft p-3">
              <p className="text-sm font-medium text-[#b42323]">Cancel this request? Workers who applied will be notified.</p>
              <div className="mt-3 flex gap-2">
                <Button variant="outline" size="sm" className="flex-1" onClick={() => setConfirmCancel(false)}>Keep it</Button>
                <Button variant="danger" size="sm" className="flex-1" disabled={cancel.isPending} onClick={() => cancel.mutate()}>Yes, cancel</Button>
              </div>
            </div>
          ) : (
            <Button variant="danger" className="w-full" onClick={() => setConfirmCancel(true)}>Cancel request</Button>
          )}
        </div>
      )}
    </>
  )

  return bare ? body : <Card className="p-5">{body}</Card>
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 px-3.5 py-2.5">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="text-right font-medium text-ink">{value}</dd>
    </div>
  )
}
