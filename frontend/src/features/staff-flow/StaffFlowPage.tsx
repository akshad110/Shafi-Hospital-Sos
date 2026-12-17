import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  ChevronRight,
  HandHelping,
  HeartPulse,
  Phone,
  PhoneCall,
  PhoneOff,
  ShieldCheck,
  Siren,
  Star,
  Stethoscope,
} from 'lucide-react'
import { worker, workers } from '../../services/api'
import type { Worker, WorkerCategory, WorkerCredentialLevel } from '../../types/domain'
import { cn, dateOnly, daysLeft, errorMessage, initials, when } from '../../lib/utils'
import { useDebounced } from '../../hooks/useDebounced'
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
    description: 'Medical Officers — Intern & Certified doctors who can work M.O. duties.',
    icon: Stethoscope,
  },
  {
    key: 'nursing',
    shortLabel: 'Nursing Staff',
    title: 'Nursing Staff',
    listTitle: 'List of Nursing Staff',
    defaultRoleName: 'Nursing Staff',
    description: 'Registered, ICU, and ER nurses available for urgent shifts.',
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
  const wide = useMediaQuery('(min-width: 1024px)')
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebounced(search)
  const [levelFilter, setLevelFilter] = useState<'' | WorkerCredentialLevel>('')
  const [contactFilter, setContactFilter] = useState<'all' | 'anytime' | 'not_anytime'>('all')
  const [sosOpen, setSosOpen] = useState(false)
  const [sosPreferred, setSosPreferred] = useState<PreferredStaff | null>(null)

  const roleKey = (params.get('role') || '') as '' | WorkerCategory
  const selectedWorkerId = params.get('workerId') || ''
  const selectedRole = ROLE_CATEGORIES.find((item) => item.key === roleKey)

  // Fetch all workers on Step 1 so each role card shows its live DB count
  const countsQuery = useQuery({
    queryKey: ['workers', 'urgent-counts'],
    queryFn: () => workers(),
    enabled: !selectedRole,
  })

  // Fetch workers for the selected role directly from the database with filters
  const roleWorkersQuery = useQuery({
    queryKey: ['workers', 'urgent-role', selectedRole?.key, debouncedSearch, levelFilter, contactFilter],
    queryFn: () =>
      workers(debouncedSearch || undefined, {
        category: selectedRole!.key,
        credentialLevel: levelFilter || undefined,
        available24x7:
          contactFilter === 'anytime' ? true : contactFilter === 'not_anytime' ? false : undefined,
      }),
    enabled: Boolean(selectedRole),
  })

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

  function countForRole(key: WorkerCategory) {
    return (countsQuery.data || []).filter((w) => inferCategory(w) === key).length
  }

  const roleWorkers = roleWorkersQuery.data || []
  const activeWorkerId = selectedWorkerId || (wide && selectedRole ? roleWorkers[0]?.id || '' : '')

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Urgent Emergency"
        title={!selectedRole ? 'Need staff now' : selectedRole.listTitle}
        description={
          !selectedRole
            ? 'Choose a role to see registered staff who can work this role from the database.'
            : `Showing registered ${selectedRole.title} from the database. Filter by whether they can be contacted anytime.`
        }
        actions={
          selectedRole && (
            <Button variant="sos" size="sm" onClick={() => openSosForm(null)}>
              <Siren className="h-4 w-4" /> Open SOS Form
            </Button>
          )
        }
      />

      {/* Breadcrumb when inside a role */}
      {selectedRole && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setLevelFilter('')
              setContactFilter('all')
              setSearch('')
              updateParams({ role: undefined, workerId: undefined })
            }}
          >
            <ArrowLeft className="h-4 w-4" /> Back to roles
          </Button>
          <span className="text-muted">Urgent Emergency</span>
          <ChevronRight className="h-4 w-4 text-faint" />
          <span className="font-semibold text-ink">{selectedRole.title}</span>
        </div>
      )}

      {/* STEP 1: Role Selection (M.O. / Nursing Staff / Care Taker) */}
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
                  setContactFilter('all')
                  setSearch('')
                  updateParams({ role: item.key, workerId: undefined })
                }}
                className={cn(
                  'group flex flex-col justify-between rounded-2xl border border-line bg-white p-5 text-left transition-all',
                  interactiveCard,
                )}
              >
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="grid h-12 w-12 place-items-center rounded-xl bg-sos-soft text-sos transition-colors group-hover:bg-sos group-hover:text-white">
                      <Icon className="h-6 w-6" />
                    </span>
                    <span className="rounded-full bg-canvas px-2.5 py-1 text-xs font-semibold text-muted ring-1 ring-inset ring-line">
                      {countsQuery.isLoading ? '…' : `${count} staff`}
                    </span>
                  </div>
                  <h2 className="mt-4 text-lg font-semibold text-ink group-hover:text-brand-deep">{item.title}</h2>
                  <p className="mt-1.5 text-sm leading-6 text-muted">{item.description}</p>
                </div>
                <div className="mt-5 flex items-center justify-between border-t border-line pt-3.5 text-sm font-semibold text-brand-deep">
                  <span>View {item.shortLabel} list</span>
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </div>
              </button>
            )
          })}
        </div>
      )}

      {/* STEP 2: Database List of Users for Selected Role + Can Contact Anytime / Not Filter */}
      {selectedRole && (
        <div className="space-y-4">
          {/* Two Contact Preference Options + Search + Intern/Certified Filter */}
          <Card className="space-y-3 p-3.5 sm:p-4">
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-[0.12em] text-muted">
                Contact availability (from user registration)
              </p>
              <div className="grid gap-2 sm:grid-cols-3">
                <button
                  type="button"
                  onClick={() => {
                    setContactFilter('all')
                    updateParams({ workerId: undefined })
                  }}
                  className={cn(
                    'flex items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm font-semibold transition-colors',
                    contactFilter === 'all'
                      ? 'border-navy bg-navy text-white'
                      : 'border-line bg-white text-ink hover:bg-canvas',
                  )}
                >
                  All {selectedRole.shortLabel}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setContactFilter('anytime')
                    updateParams({ workerId: undefined })
                  }}
                  className={cn(
                    'flex items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm font-semibold transition-colors',
                    contactFilter === 'anytime'
                      ? 'border-brand bg-brand text-white'
                      : 'border-line bg-white text-ink hover:border-brand/50 hover:bg-mint/40',
                  )}
                >
                  <PhoneCall className="h-4 w-4" /> Can contact anytime
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setContactFilter('not_anytime')
                    updateParams({ workerId: undefined })
                  }}
                  className={cn(
                    'flex items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm font-semibold transition-colors',
                    contactFilter === 'not_anytime'
                      ? 'border-sos bg-sos text-white'
                      : 'border-line bg-white text-ink hover:border-sos/40 hover:bg-sos-soft/40',
                  )}
                >
                  <PhoneOff className="h-4 w-4" /> Cannot contact anytime
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-3 border-t border-line pt-3 sm:flex-row sm:items-center sm:justify-between">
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

          {roleWorkersQuery.isLoading && (
            <div className="grid gap-4 sm:grid-cols-2">
              {[0, 1, 2, 3].map((k) => <Skeleton key={k} className="h-32" />)}
            </div>
          )}

          {roleWorkersQuery.isError && (
            <ErrorState message={errorMessage(roleWorkersQuery.error)} onRetry={() => roleWorkersQuery.refetch()} />
          )}

          {!roleWorkersQuery.isLoading && !roleWorkersQuery.isError && roleWorkers.length === 0 && (
            <Card>
              <EmptyState
                title={`No ${selectedRole.shortLabel} found`}
                body={
                  contactFilter !== 'all' || levelFilter || search
                    ? 'No staff match the selected contact or credential filters. Try switching filters or post an SOS form.'
                    : `No registered ${selectedRole.shortLabel} found in the database yet. You can still broadcast an SOS request.`
                }
                action={
                  <Button variant="sos" size="sm" onClick={() => openSosForm(null)}>
                    <Siren className="h-4 w-4" /> Open SOS Form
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
                  const level = inferCredentialLevel(person)
                  const anytime = Boolean(person.available24x7)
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
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset',
                                anytime
                                  ? 'bg-success-soft text-[#05603a] ring-success/25'
                                  : 'bg-canvas text-muted ring-line',
                              )}
                            >
                              {anytime ? <PhoneCall className="h-3 w-3" /> : <PhoneOff className="h-3 w-3" />}
                              {anytime ? 'Can contact anytime' : 'Not anytime'}
                            </span>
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
                      onRequest={(person) => openSosForm({ name: person.name, phone: person.phone })}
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
                  onRequest={(person) => {
                    updateParams({ workerId: undefined })
                    openSosForm({ name: person.name, phone: person.phone })
                  }}
                />
              )}
            </Modal>
          )}
        </div>
      )}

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
  onRequest,
}: {
  id: string
  roleMeta: RoleMeta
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
  const anytime = Boolean(person.available24x7)
  const expiring = daysLeft(person.credentialExpiry) <= 30

  return (
    <div>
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

      {/* Contact Anytime Status Banner */}
      <div
        className={cn(
          'mt-4 flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-semibold',
          anytime
            ? 'border-success/30 bg-success-soft text-[#05603a]'
            : 'border-line bg-canvas text-muted',
        )}
      >
        {anytime ? <PhoneCall className="h-4 w-4 shrink-0" /> : <PhoneOff className="h-4 w-4 shrink-0" />}
        <span>{anytime ? 'Can contact anytime (24/7 emergency reach)' : 'Cannot contact anytime (scheduled hours only)'}</span>
      </div>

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
        <Button variant="sos" className="mt-3 w-full" onClick={() => onRequest(person)}>
          <Siren className="h-4 w-4" /> Send Urgent Request to {person.name}
        </Button>
      </div>
    </div>
  )
}
