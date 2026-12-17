import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  ChevronRight,
  ClipboardList,
  HandHelping,
  HeartPulse,
  Phone,
  ShieldCheck,
  Siren,
  Star,
  Stethoscope,
  UserCheck,
  Users,
} from 'lucide-react'
import { worker, workers } from '../../services/api'
import type { Worker, WorkerCategory, WorkerCredentialLevel } from '../../types/domain'
import { cn, dateOnly, daysLeft, errorMessage, initials, when } from '../../lib/utils'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card, interactiveCard } from '../../components/ui/Card'
import { Chip } from '../../components/ui/Chip'
import { SearchInput } from '../../components/ui/Field'
import { Modal } from '../../components/ui/Modal'
import { PageHeader } from '../../components/ui/PageHeader'
import { EmptyState, ErrorState, Skeleton } from '../../components/ui/States'
import { QuickSosModal, type PreferredStaff } from './QuickSosModal'

interface RoleMeta {
  key: WorkerCategory
  shortLabel: string
  title: string
  listTitle: string
  defaultRoleName: string
  description: string
  icon: typeof Stethoscope
}

const ROLE_CATEGORIES: RoleMeta[] = [
  {
    key: 'mo',
    shortLabel: 'M.O.',
    title: 'M.O.',
    listTitle: 'List of M.O.',
    defaultRoleName: 'Medical Officer (M.O.)',
    description: 'Medical Officers — Intern & Certified doctors for emergency, ICU, and ward cover.',
    icon: Stethoscope,
  },
  {
    key: 'nursing',
    shortLabel: 'Nursing Staff',
    title: 'Nursing Staff',
    listTitle: 'List of Nursing Staff',
    defaultRoleName: 'Nursing Staff',
    description: 'Registered, ICU, and ER nurses — Intern & Certified nursing professionals.',
    icon: HeartPulse,
  },
  {
    key: 'caretaker',
    shortLabel: 'Care Taker',
    title: 'Care Taker',
    listTitle: 'List of Care Takers',
    defaultRoleName: 'Care Taker',
    description: 'Trained ward care takers and bedside patient support staff.',
    icon: HandHelping,
  },
]

function inferCategory(person: Worker): WorkerCategory | undefined {
  if (person.category) return person.category
  const role = (person.role || '').toLowerCase()
  if (/\bm\.?o\.?\b|medical officer|doctor|physician|mbbs/.test(role)) return 'mo'
  if (/nurse|nursing|gnm|anm/.test(role)) return 'nursing'
  if (/care\s*taker|caregiver|attendant|ward\s*boy|helper/.test(role)) return 'caretaker'
  return undefined
}

function inferCredentialLevel(person: Worker): WorkerCredentialLevel {
  if (person.credentialLevel) return person.credentialLevel
  const text = `${person.role || ''} ${person.experience || ''} ${(person.qualifications || []).join(' ')}`.toLowerCase()
  if (/intern|trainee|student/.test(text)) return 'intern'
  return person.verified ? 'certified' : 'intern'
}

export default function StaffFlowPage() {
  const navigate = useNavigate()
  const wide = useMediaQuery('(min-width: 1024px)')
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState('')
  const [levelFilter, setLevelFilter] = useState<'' | WorkerCredentialLevel>('')
  const [sosOpen, setSosOpen] = useState(false)
  const [sosPreferred, setSosPreferred] = useState<PreferredStaff | null>(null)

  const mode: 'urgent' | 'request' = params.get('mode') === 'request' ? 'request' : 'urgent'
  const roleKey = (params.get('role') || '') as '' | WorkerCategory
  const view = params.get('view') || ''
  const selectedWorkerId = params.get('workerId') || ''

  const selectedRole = ROLE_CATEGORIES.find((item) => item.key === roleKey)
  const isUrgent = mode === 'urgent'

  const allWorkersQuery = useQuery({
    queryKey: ['workers', 'staff-flow'],
    queryFn: () => workers(),
  })

  const allWorkers = (allWorkersQuery.data || []).map((person) => ({
    ...person,
    category: inferCategory(person),
    credentialLevel: inferCredentialLevel(person),
    emergencyAvailable: person.emergencyAvailable ?? true,
  }))

  function updateParams(patch: Record<string, string | undefined>) {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next)
  }

  function openSosForm(preferred?: PreferredStaff | null) {
    setSosPreferred(preferred || null)
    setSosOpen(true)
  }

  function openRequestForm(roleName: string, preferred?: PreferredStaff | null) {
    const query = new URLSearchParams({ role: roleName })
    if (preferred?.name) query.set('workerName', preferred.name)
    if (preferred?.phone) query.set('workerPhone', preferred.phone)
    navigate(`/requests/new?${query.toString()}`)
  }

  function countForRole(key: WorkerCategory) {
    return allWorkers.filter((w) => w.category === key && (!isUrgent || w.emergencyAvailable)).length
  }

  const roleWorkers = selectedRole
    ? allWorkers.filter((person) => {
        if (person.category !== selectedRole.key) return false
        if (isUrgent && !person.emergencyAvailable) return false
        if (levelFilter && person.credentialLevel !== levelFilter) return false
        if (search.trim()) {
          const term = search.trim().toLowerCase()
          const haystack = `${person.name} ${person.role} ${person.experience} ${(person.skills || []).join(' ')}`.toLowerCase()
          if (!haystack.includes(term)) return false
        }
        return true
      })
    : []

  const activeWorkerId = selectedWorkerId || (wide && view === 'available' ? roleWorkers[0]?.id || '' : '')

  return (
    <div className="space-y-6">
      {/* Top Header & Mode Switch */}
      <PageHeader
        eyebrow={isUrgent ? 'Urgent Emergency' : 'New Request'}
        title={
          !selectedRole
            ? isUrgent
              ? 'Need staff now'
              : 'New staffing request'
            : view === 'available'
              ? selectedRole.listTitle
              : `${selectedRole.title} — Choose option`
        }
        description={
          !selectedRole
            ? 'Select a staff category first to view available professionals or open a request form.'
            : view === 'available'
              ? isUrgent
                ? `Available ${selectedRole.title} ready for emergency duty. Click a profile for verified details and contact.`
                : `Browse Intern & Certified ${selectedRole.title}. Click a profile to view verified details and request.`
              : isUrgent
                ? `Choose between broadcasting an SOS form or viewing ${selectedRole.title} marked "Emergency — I am Available".`
                : `Browse the ${selectedRole.listTitle.toLowerCase()} or fill out the full staffing request form.`
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={isUrgent ? 'sos' : 'outline'}
              size="sm"
              onClick={() => {
                setLevelFilter('')
                setSearch('')
                setParams({ mode: 'urgent' })
              }}
            >
              <Siren className="h-4 w-4" /> Urgent Emergency
            </Button>
            <Button
              variant={!isUrgent ? 'primary' : 'outline'}
              size="sm"
              onClick={() => {
                setLevelFilter('')
                setSearch('')
                setParams({ mode: 'request' })
              }}
            >
              <ClipboardList className="h-4 w-4" /> New Request
            </Button>
          </div>
        }
      />

      {/* Breadcrumb navigation when deeper than Step 1 */}
      {selectedRole && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (view === 'available') {
                  updateParams({ view: undefined, workerId: undefined })
                } else {
                  updateParams({ role: undefined, view: undefined, workerId: undefined })
                }
              }}
            >
              <ArrowLeft className="h-4 w-4" /> Back
            </Button>
            <span className="text-muted">{isUrgent ? 'Urgent Emergency' : 'New Request'}</span>
            <ChevronRight className="h-4 w-4 text-faint" />
            <button
              type="button"
              onClick={() => updateParams({ view: undefined, workerId: undefined })}
              className={cn('font-semibold', view ? 'text-muted hover:text-ink' : 'text-ink')}
            >
              {selectedRole.title}
            </button>
            {view === 'available' && (
              <>
                <ChevronRight className="h-4 w-4 text-faint" />
                <span className="font-semibold text-ink">
                  {isUrgent ? 'Emergency — I am Available' : selectedRole.listTitle}
                </span>
              </>
            )}
          </div>

          {view === 'available' && (
            <Button
              variant={isUrgent ? 'sos' : 'primary'}
              size="sm"
              onClick={() => (isUrgent ? openSosForm(null) : openRequestForm(selectedRole.defaultRoleName, null))}
            >
              {isUrgent ? <Siren className="h-4 w-4" /> : <ClipboardList className="h-4 w-4" />}
              {isUrgent ? 'Open SOS Form' : 'Open Request Form'}
            </Button>
          )}
        </div>
      )}

      {/* STEP 1: Role Category Selection (M.O. / Nursing Staff / Care Taker) */}
      {!selectedRole && (
        <div className="grid gap-4 md:grid-cols-3">
          {ROLE_CATEGORIES.map((item) => {
            const Icon = item.icon
            const count = countForRole(item.key)
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setLevelFilter('')
                  setSearch('')
                  updateParams({ role: item.key, view: undefined, workerId: undefined })
                }}
                className={cn(
                  'group flex flex-col justify-between rounded-2xl border border-line bg-white p-5 text-left transition-all',
                  interactiveCard,
                )}
              >
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <span
                      className={cn(
                        'grid h-12 w-12 place-items-center rounded-xl transition-colors',
                        isUrgent ? 'bg-sos-soft text-sos group-hover:bg-sos group-hover:text-white' : 'bg-mint text-brand group-hover:bg-brand group-hover:text-white',
                      )}
                    >
                      <Icon className="h-6 w-6" />
                    </span>
                    <span className="rounded-full bg-canvas px-2.5 py-1 text-xs font-semibold text-muted ring-1 ring-inset ring-line">
                      {allWorkersQuery.isLoading ? '…' : `${count} available`}
                    </span>
                  </div>
                  <h2 className="mt-4 text-lg font-semibold text-ink group-hover:text-brand-deep">{item.title}</h2>
                  <p className="mt-1.5 text-sm leading-6 text-muted">{item.description}</p>
                </div>
                <div className="mt-5 flex items-center justify-between border-t border-line pt-3.5 text-sm font-semibold text-brand-deep">
                  <span>Open {item.shortLabel}</span>
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </div>
              </button>
            )
          })}
        </div>
      )}

      {/* STEP 2: After selecting a role -> SOS / Form OR Emergency I am Available / Staff List (Image 5) */}
      {selectedRole && !view && (
        <div className="grid gap-5 md:grid-cols-2">
          {/* Left Branch: SOS / Request Form */}
          <Card className="flex flex-col justify-between p-5 sm:p-6">
            <div>
              <div className="flex items-center justify-between gap-3">
                <span className={cn('grid h-12 w-12 place-items-center rounded-xl', isUrgent ? 'bg-sos-soft text-sos' : 'bg-mint text-brand')}>
                  {isUrgent ? <Siren className="h-6 w-6" /> : <ClipboardList className="h-6 w-6" />}
                </span>
                <Badge status={isUrgent ? 'urgent' : 'approved'}>{isUrgent ? 'SOS Form' : 'Request Form'}</Badge>
              </div>
              <h2 className="mt-4 text-xl font-semibold text-ink">
                {isUrgent ? 'SOS' : 'Create Request Form'}
              </h2>
              <p className="mt-2 text-sm leading-6 text-muted">
                {isUrgent
                  ? `Broadcast an urgent SOS staffing form for ${selectedRole.title}. Set shift timings, pay, and emergency location.`
                  : `Fill out the complete staffing request form for ${selectedRole.title} with dates, shift hours, daily pay, and required documents.`}
              </p>
            </div>
            <div className="mt-6">
              <Button
                variant={isUrgent ? 'sos' : 'primary'}
                className="w-full"
                onClick={() => (isUrgent ? openSosForm(null) : openRequestForm(selectedRole.defaultRoleName, null))}
              >
                {isUrgent ? <Siren className="h-4 w-4" /> : <ClipboardList className="h-4 w-4" />}
                {isUrgent ? `Open ${selectedRole.shortLabel} SOS Form` : `Open ${selectedRole.shortLabel} Request Form`}
              </Button>
            </div>
          </Card>

          {/* Right Branch: Emergency — I am Available / List of Staff */}
          <Card className="flex flex-col justify-between p-5 sm:p-6">
            <div>
              <div className="flex items-center justify-between gap-3">
                <span className="grid h-12 w-12 place-items-center rounded-xl bg-action-soft text-navy">
                  <UserCheck className="h-6 w-6" />
                </span>
                <span className="rounded-full bg-mint px-2.5 py-1 text-xs font-semibold text-brand-deep">
                  {allWorkersQuery.isLoading ? '…' : `${countForRole(selectedRole.key)} ready`}
                </span>
              </div>
              <h2 className="mt-4 text-xl font-semibold text-ink">
                {isUrgent ? 'Emergency — I am Available' : selectedRole.listTitle}
              </h2>
              <p className="mt-2 text-sm leading-6 text-muted">
                {isUrgent
                  ? `View the ${selectedRole.listTitle.toLowerCase()} who are immediately available for emergency duty, with Intern/Certified status and reviews.`
                  : `View the ${selectedRole.listTitle.toLowerCase()} (Intern or Certified), check verified details and reviews, and send a request with their contact number.`}
              </p>
            </div>
            <div className="mt-6">
              <Button
                variant="navy"
                className="w-full"
                onClick={() => updateParams({ view: 'available', workerId: undefined })}
              >
                <Users className="h-4 w-4" />
                {isUrgent ? `View Available ${selectedRole.shortLabel}` : `View ${selectedRole.listTitle}`}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* STEP 3 & 4: List of M.O. / Nursing Staff / Care Taker + Verified Details (Images 3 & 4) */}
      {selectedRole && view === 'available' && (
        <div className="space-y-4">
          <Card className="p-3 sm:p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1 sm:max-w-sm">
                <SearchInput
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={`Search ${selectedRole.shortLabel} by name or skill`}
                  aria-label={`Search ${selectedRole.shortLabel}`}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Chip active={levelFilter === ''} onClick={() => setLevelFilter('')}>All</Chip>
                <Chip active={levelFilter === 'intern'} onClick={() => setLevelFilter('intern')}>Intern</Chip>
                <Chip active={levelFilter === 'certified'} onClick={() => setLevelFilter('certified')}>Certified</Chip>
              </div>
            </div>
          </Card>

          {allWorkersQuery.isLoading && (
            <div className="grid gap-4 sm:grid-cols-2">
              {[0, 1, 2, 3].map((k) => <Skeleton key={k} className="h-32" />)}
            </div>
          )}

          {allWorkersQuery.isError && (
            <ErrorState message={errorMessage(allWorkersQuery.error)} onRetry={() => allWorkersQuery.refetch()} />
          )}

          {!allWorkersQuery.isLoading && !allWorkersQuery.isError && roleWorkers.length === 0 && (
            <Card>
              <EmptyState
                title={`No ${selectedRole.shortLabel} found`}
                body={
                  levelFilter || search
                    ? 'Try clearing your filter or search term, or post a request form directly.'
                    : `No ${selectedRole.shortLabel} are currently listed as available. You can still post a request form.`
                }
                action={
                  <Button
                    variant={isUrgent ? 'sos' : 'primary'}
                    size="sm"
                    onClick={() => (isUrgent ? openSosForm(null) : openRequestForm(selectedRole.defaultRoleName, null))}
                  >
                    {isUrgent ? 'Open SOS Form' : 'Open Request Form'}
                  </Button>
                }
              />
            </Card>
          )}

          {roleWorkers.length > 0 && (
            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
              <div className="space-y-3">
                {roleWorkers.map((person) => {
                  const active = activeWorkerId === person.id
                  const level = person.credentialLevel || 'intern'
                  return (
                    <button
                      key={person.id}
                      type="button"
                      onClick={() => updateParams({ workerId: person.id })}
                      className={cn(
                        'flex w-full items-start justify-between gap-4 rounded-2xl border p-4 text-left transition-all',
                        active ? 'border-brand/50 bg-mint/50 shadow-sm' : cn('border-line bg-white', interactiveCard),
                      )}
                    >
                      <div className="flex min-w-0 items-start gap-3.5">
                        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-navy/10 text-sm font-bold text-navy">
                          {initials(person.name)}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-ink">{person.name}</span>
                            {person.verified && <BadgeCheck className="h-4 w-4 shrink-0 text-action" />}
                          </div>
                          <p className="mt-0.5 text-xs text-muted">{person.role} · {person.experience}</p>
                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                            <span
                              className={cn(
                                'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset',
                                level === 'certified'
                                  ? 'bg-mint text-brand-deep ring-brand/25'
                                  : 'bg-action-soft text-navy ring-navy/20',
                              )}
                            >
                              {level === 'certified' ? 'Certified' : 'Intern'}
                            </span>
                            {isUrgent && person.emergencyAvailable && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-sos-soft px-2 py-0.5 text-[11px] font-semibold text-sos">
                                <span className="h-1.5 w-1.5 rounded-full bg-sos" /> I am Available
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        <div className="inline-flex items-center gap-1 rounded-lg bg-canvas px-2 py-1 text-xs font-semibold text-ink ring-1 ring-inset ring-line">
                          <Star className="h-3.5 w-3.5 fill-[#c47b16] text-[#c47b16]" />
                          {(person.ratingCount || 0) > 0 ? (
                            <span>{person.ratingAverage}</span>
                          ) : (
                            <span className="text-muted">New</span>
                          )}
                        </div>
                        <p className="mt-1 text-[11px] text-muted">
                          {(person.ratingCount || 0) > 0
                            ? `${person.ratingCount} review${person.ratingCount === 1 ? '' : 's'}`
                            : 'No reviews yet'}
                        </p>
                      </div>
                    </button>
                  )
                })}
              </div>

              {wide && activeWorkerId && (
                <aside className="sticky top-24 min-w-0">
                  <Card className="p-5">
                    <VerifiedStaffDetail
                      id={activeWorkerId}
                      roleMeta={selectedRole}
                      isUrgent={isUrgent}
                      onRequest={(person) => {
                        const preferred = { name: person.name, phone: person.phone }
                        if (isUrgent) openSosForm(preferred)
                        else openRequestForm(selectedRole.defaultRoleName, preferred)
                      }}
                    />
                  </Card>
                </aside>
              )}
            </div>
          )}

          {!wide && (
            <Modal
              open={Boolean(selectedWorkerId)}
              title="Verified details"
              onClose={() => updateParams({ workerId: undefined })}
            >
              {selectedWorkerId && (
                <VerifiedStaffDetail
                  id={selectedWorkerId}
                  roleMeta={selectedRole}
                  isUrgent={isUrgent}
                  onRequest={(person) => {
                    const preferred = { name: person.name, phone: person.phone }
                    updateParams({ workerId: undefined })
                    if (isUrgent) openSosForm(preferred)
                    else openRequestForm(selectedRole.defaultRoleName, preferred)
                  }}
                />
              )}
            </Modal>
          )}
        </div>
      )}

      {/* Reusable SOS Modal (opened from Step 2 SOS button or Step 4 Urgent Request button) */}
      <QuickSosModal
        open={sosOpen}
        onClose={() => setSosOpen(false)}
        defaultRole={selectedRole?.defaultRoleName || 'Medical Officer (M.O.)'}
        preferredStaff={sosPreferred}
      />
    </div>
  )
}

function VerifiedStaffDetail({
  id,
  roleMeta,
  isUrgent,
  onRequest,
}: {
  id: string
  roleMeta: RoleMeta
  isUrgent: boolean
  onRequest: (person: Worker) => void
}) {
  const query = useQuery({ queryKey: ['worker', id], queryFn: () => worker(id) })
  if (query.isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-14" />
        <Skeleton className="h-32" />
        <Skeleton className="h-24" />
      </div>
    )
  }
  if (query.isError || !query.data) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />
  }

  const person = query.data
  const level = inferCredentialLevel(person)
  const expiring = daysLeft(person.credentialExpiry) <= 30

  return (
    <div>
      {/* Header */}
      <div className="flex items-start gap-3">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-navy text-sm font-bold text-white">
          {initials(person.name)}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-1.5 font-semibold text-ink">
            <span className="truncate">{person.name}</span>
            {person.verified && <BadgeCheck className="h-4 w-4 shrink-0 text-action" />}
          </h2>
          <p className="text-xs text-muted">{person.role} · {person.city}</p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Badge status={person.verified ? 'approved' : 'pending_review'}>
              {person.verified ? 'Verified' : 'Pending verification'}
            </Badge>
            <span
              className={cn(
                'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset',
                level === 'certified'
                  ? 'bg-mint text-brand-deep ring-brand/25'
                  : 'bg-action-soft text-navy ring-navy/20',
              )}
            >
              {level === 'certified' ? 'Certified' : 'Intern'}
            </span>
          </div>
        </div>
      </div>

      {/* Verified Details Section */}
      <div className="mt-4">
        <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-muted">
          <ShieldCheck className="h-3.5 w-3.5 text-brand" /> Verified details
        </p>
        <dl className="mt-2 divide-y divide-line rounded-xl border border-line text-sm">
          <div className="flex justify-between gap-3 px-3.5 py-2.5">
            <dt className="text-muted">Experience</dt>
            <dd className="font-medium text-ink">{person.experience}</dd>
          </div>
          <div className="flex justify-between gap-3 px-3.5 py-2.5">
            <dt className="text-muted">Availability</dt>
            <dd className="font-medium text-ink">{person.availability}</dd>
          </div>
          <div className="flex justify-between gap-3 px-3.5 py-2.5">
            <dt className="text-muted">Qualifications</dt>
            <dd className="text-right font-medium text-ink">{(person.qualifications || []).join(', ') || '—'}</dd>
          </div>
          <div className="flex justify-between gap-3 px-3.5 py-2.5">
            <dt className="text-muted">Certificates</dt>
            <dd className="text-right font-medium text-ink">{(person.certifications || []).join(', ') || '—'}</dd>
          </div>
          <div className="flex justify-between gap-3 px-3.5 py-2.5">
            <dt className="text-muted">Skills</dt>
            <dd className="text-right font-medium text-ink">{(person.skills || []).join(', ') || '—'}</dd>
          </div>
          <div className="flex justify-between gap-3 px-3.5 py-2.5">
            <dt className="text-muted">Credential expiry</dt>
            <dd className={cn('font-medium', expiring ? 'text-[#c42a2a]' : 'text-ink')}>
              {dateOnly(person.credentialExpiry)}
            </dd>
          </div>
        </dl>
      </div>

      {/* Reviews */}
      <div className="mt-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">Reviews</p>
          {(person.ratingCount || 0) > 0 && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink">
              <Star className="h-3.5 w-3.5 fill-[#c47b16] text-[#c47b16]" />
              {person.ratingAverage} ({person.ratingCount})
            </span>
          )}
        </div>
        {(person.reviews || []).length === 0 ? (
          <p className="mt-1.5 text-xs text-muted">No hospital reviews yet.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {(person.reviews || []).slice(0, 2).map((review) => (
              <li key={review.id} className="rounded-xl bg-canvas px-3 py-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{review.hospitalName}</span>
                  <span className="text-[11px] text-faint">{when(review.updatedAt || review.createdAt)}</span>
                </div>
                {review.comment && <p className="mt-1 leading-5 text-muted">{review.comment}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Below Details: Request option with M.O. / Staff Number (Image 4) */}
      <div className="mt-5 rounded-2xl border border-brand/30 bg-mint/45 p-4">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-brand-deep">
          {roleMeta.shortLabel} Contact & Request
        </p>
        {person.phone && (
          <div className="mt-2 flex items-center justify-between gap-3 rounded-xl bg-white px-3.5 py-2.5 ring-1 ring-line">
            <div className="min-w-0">
              <p className="text-[11px] text-muted">{roleMeta.shortLabel} Number</p>
              <p className="truncate text-sm font-semibold text-ink">{person.phone}</p>
            </div>
            <a
              href={`tel:${person.phone.replace(/\s/g, '')}`}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-mint px-3 py-1.5 text-xs font-semibold text-brand-deep transition-colors hover:bg-brand hover:text-white"
            >
              <Phone className="h-3.5 w-3.5" /> Call
            </a>
          </div>
        )}
        <Button
          variant={isUrgent ? 'sos' : 'primary'}
          className="mt-3 w-full"
          onClick={() => onRequest(person)}
        >
          {isUrgent ? <Siren className="h-4 w-4" /> : <ClipboardList className="h-4 w-4" />}
          {isUrgent ? `Send Urgent Request to ${person.name}` : `Request ${person.name}`}
        </Button>
      </div>
    </div>
  )
}
