import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  ChevronDown,
  ChevronRight,
  HandHelping,
  HeartPulse,
  Phone,
  PhoneCall,
  PhoneOff,
  Send,
  ShieldCheck,
  Siren,
  SlidersHorizontal,
  Sparkles,
  Star,
  Stethoscope,
  X,
} from 'lucide-react'
import { worker, workers } from '../../services/api'
import type { Worker, WorkerCategory, WorkerCredentialLevel } from '../../types/domain'
import { cn, dateOnly, daysLeft, errorMessage, initials, when } from '../../lib/utils'
import { useDebounced } from '../../hooks/useDebounced'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card, interactiveCard } from '../../components/ui/Card'
import { SearchInput, Select } from '../../components/ui/Field'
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
  if (person.category === 'mo' || person.category === 'nursing' || person.category === 'caretaker') {
    return person.category
  }
  const role = (person.role || '').toLowerCase()
  if (/\bm\.?o\.?\b|medical\s*officer|doctor|physician|mbbs/.test(role)) return 'mo'
  if (/nurse|nursing|gnm|anm/.test(role)) return 'nursing'
  if (/care\s*taker|caregiver|caretaker|attendant|ward\s*boy|helper/.test(role)) return 'caretaker'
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
  const [availabilityFilter, setAvailabilityFilter] = useState<'all' | 'anytime' | 'not_anytime'>('all')
  const [levelFilter, setLevelFilter] = useState<'' | WorkerCredentialLevel>('')
  const [skillFilter, setSkillFilter] = useState('')
  const [filterMenuOpen, setFilterMenuOpen] = useState(false)
  const [sosOpen, setSosOpen] = useState(false)
  const [sosPreferred, setSosPreferred] = useState<PreferredStaff | null>(null)
  const filterRef = useRef<HTMLDivElement>(null)

  const roleKey = (params.get('role') || '') as '' | WorkerCategory
  const selectedWorkerId = params.get('workerId') || ''
  const selectedRole = ROLE_CATEGORIES.find((item) => item.key === roleKey)

  useEffect(() => {
    const onOutside = (event: MouseEvent) => {
      if (filterRef.current && !filterRef.current.contains(event.target as Node)) {
        setFilterMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onOutside)
    return () => document.removeEventListener('mousedown', onOutside)
  }, [])

  // Fetch all registered staff in directory scope so category counts and available skills are always accurate
  const directoryQuery = useQuery({
    queryKey: ['workers', 'urgent-directory'],
    queryFn: () => workers(undefined, { scope: 'directory' }),
  })

  // Fetch filtered workers for the selected role directly from the database
  const roleWorkersQuery = useQuery({
    queryKey: [
      'workers',
      'urgent-role',
      selectedRole?.key,
      debouncedSearch,
      availabilityFilter,
      levelFilter,
      skillFilter,
    ],
    queryFn: () =>
      workers(debouncedSearch || undefined, {
        scope: 'directory',
        category: selectedRole!.key,
        credentialLevel: levelFilter || undefined,
        available24x7:
          availabilityFilter === 'anytime' ? true : availabilityFilter === 'not_anytime' ? false : undefined,
        skill: skillFilter || undefined,
      }),
    enabled: Boolean(selectedRole),
  })

  // Build distinct skill options for the currently selected role from the directory
  const availableSkills = useMemo(() => {
    if (!selectedRole) return []
    const set = new Set<string>()
    for (const person of directoryQuery.data || []) {
      if (inferCategory(person) !== selectedRole.key) continue
      for (const skill of person.skills || []) {
        const clean = skill.trim()
        if (clean) set.add(clean)
      }
    }
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [directoryQuery.data, selectedRole])

  function updateParams(patch: Record<string, string | undefined>) {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next)
  }

  function resetFilters() {
    setAvailabilityFilter('all')
    setLevelFilter('')
    setSkillFilter('')
    setSearch('')
  }

  function openSosForm(preferred?: PreferredStaff | null) {
    setSosPreferred(preferred || null)
    setSosOpen(true)
  }

  function countForRole(key: WorkerCategory) {
    return (directoryQuery.data || []).filter((w) => inferCategory(w) === key).length
  }

  const activeFilterCount =
    (availabilityFilter !== 'all' ? 1 : 0) + (levelFilter ? 1 : 0) + (skillFilter ? 1 : 0)

  const roleWorkers = roleWorkersQuery.data || []
  const activeWorkerId = selectedWorkerId || (wide && selectedRole ? roleWorkers[0]?.id || '' : '')

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Urgent SOS"
        title={!selectedRole ? 'Urgent SOS' : selectedRole.listTitle}
        description={
          !selectedRole
            ? 'Choose a registered staff category to browse available professionals, call 24/7 staff directly, or send a job request.'
            : `Browse registered ${selectedRole.title}. Filter by 24/7 availability, credential level, or skills.`
        }
        actions={
          selectedRole && (
            <Button variant="sos" size="sm" onClick={() => openSosForm(null)}>
              <Siren className="h-4 w-4" /> Broadcast SOS Form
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
              resetFilters()
              setFilterMenuOpen(false)
              updateParams({ role: undefined, workerId: undefined })
            }}
          >
            <ArrowLeft className="h-4 w-4" /> Back to categories
          </Button>
          <span className="text-muted">Urgent SOS</span>
          <ChevronRight className="h-4 w-4 text-faint" />
          <span className="font-semibold text-ink">{selectedRole.title}</span>
          <span className="ml-auto text-xs font-medium text-muted">
            {roleWorkersQuery.isLoading ? 'Loading…' : `${roleWorkers.length} staff shown`}
          </span>
        </div>
      )}

      {/* STEP 1: 3 Role Categories (M.O. / Nursing Staff / Care Taker) with live DB counts */}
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
                  resetFilters()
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
                    <span
                      className={cn(
                        'rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset',
                        count > 0
                          ? 'bg-mint text-brand-deep ring-brand/25'
                          : 'bg-canvas text-muted ring-line',
                      )}
                    >
                      {directoryQuery.isLoading ? '…' : `${count} staff`}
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

      {/* STEP 2: Sticky Search Bar + Side-by-Side Multi-Filter Dropdown + Staff List */}
      {selectedRole && (
        <div className="space-y-4">
          {/* Sticky Search & Filter Bar directly below Topbar (h-14 on mobile, h-16 on sm+) */}
          <div className="sticky top-14 z-10 -mx-1 rounded-2xl border border-line bg-white/95 p-3 shadow-sm backdrop-blur-md sm:top-16 sm:p-3.5">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
              {/* Search bar */}
              <div className="min-w-0 flex-1">
                <SearchInput
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={`Search ${selectedRole.shortLabel} by name, skill, or city…`}
                  aria-label={`Search ${selectedRole.shortLabel}`}
                />
              </div>

              {/* Side-by-side Dropdown Filter */}
              <div className="relative shrink-0" ref={filterRef}>
                <button
                  type="button"
                  onClick={() => setFilterMenuOpen((open) => !open)}
                  aria-expanded={filterMenuOpen}
                  className={cn(
                    'flex h-10 w-full items-center justify-between gap-2.5 rounded-xl border px-3.5 text-sm font-semibold transition-colors sm:w-auto',
                    filterMenuOpen || activeFilterCount > 0
                      ? 'border-brand bg-mint/60 text-brand-deep'
                      : 'border-line-strong bg-white text-ink hover:border-brand/60 hover:bg-canvas',
                  )}
                >
                  <span className="inline-flex items-center gap-2">
                    <SlidersHorizontal className="h-4 w-4" />
                    Filters
                    {activeFilterCount > 0 && (
                      <span className="grid h-5 min-w-5 place-items-center rounded-full bg-brand px-1.5 text-[11px] font-bold text-white">
                        {activeFilterCount}
                      </span>
                    )}
                  </span>
                  <ChevronDown className={cn('h-4 w-4 transition-transform', filterMenuOpen && 'rotate-180')} />
                </button>

                {filterMenuOpen && (
                  <div className="absolute right-0 top-full z-30 mt-2 w-full min-w-[290px] rounded-2xl border border-line bg-white p-4 shadow-xl sm:w-80">
                    <div className="flex items-center justify-between border-b border-line pb-2.5">
                      <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">Filter {selectedRole.shortLabel}</p>
                      {activeFilterCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setAvailabilityFilter('all')
                            setLevelFilter('')
                            setSkillFilter('')
                          }}
                          className="text-xs font-semibold text-action hover:text-navy"
                        >
                          Clear all
                        </button>
                      )}
                    </div>

                    <div className="mt-3.5 space-y-3.5">
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-ink">24/7 Availability</label>
                        <Select
                          value={availabilityFilter}
                          onChange={(event) => {
                            setAvailabilityFilter(event.target.value as 'all' | 'anytime' | 'not_anytime')
                            updateParams({ workerId: undefined })
                          }}
                          aria-label="Filter by 24/7 availability"
                        >
                          <option value="all">All availability</option>
                          <option value="anytime">24/7 Available (Can contact anytime)</option>
                          <option value="not_anytime">Not 24/7 available</option>
                        </Select>
                      </div>

                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-ink">Credential Level</label>
                        <Select
                          value={levelFilter}
                          onChange={(event) => {
                            setLevelFilter(event.target.value as '' | WorkerCredentialLevel)
                            updateParams({ workerId: undefined })
                          }}
                          aria-label="Filter by credential level"
                        >
                          <option value="">All levels (Intern & Certified)</option>
                          <option value="intern">Intern</option>
                          <option value="certified">Certified</option>
                        </Select>
                      </div>

                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-ink">Skill</label>
                        <Select
                          value={skillFilter}
                          onChange={(event) => {
                            setSkillFilter(event.target.value)
                            updateParams({ workerId: undefined })
                          }}
                          aria-label="Filter by skill"
                        >
                          <option value="">All skills</option>
                          {availableSkills.map((skill) => (
                            <option key={skill} value={skill}>{skill}</option>
                          ))}
                        </Select>
                      </div>
                    </div>

                    <div className="mt-4 flex justify-end border-t border-line pt-3">
                      <Button size="sm" className="w-full" onClick={() => setFilterMenuOpen(false)}>
                        Done
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Active filter pills */}
            {(activeFilterCount > 0 || search.trim()) && (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-line pt-2.5 text-xs">
                {availabilityFilter !== 'all' && (
                  <FilterPill
                    label={availabilityFilter === 'anytime' ? '24/7 Available' : 'Not 24/7'}
                    onRemove={() => setAvailabilityFilter('all')}
                  />
                )}
                {levelFilter && (
                  <FilterPill
                    label={levelFilter === 'certified' ? 'Certified' : 'Intern'}
                    onRemove={() => setLevelFilter('')}
                  />
                )}
                {skillFilter && (
                  <FilterPill label={`Skill: ${skillFilter}`} onRemove={() => setSkillFilter('')} />
                )}
                {search.trim() && (
                  <FilterPill label={`Search: ${search.trim()}`} onRemove={() => setSearch('')} />
                )}
                <button
                  type="button"
                  onClick={resetFilters}
                  className="ml-auto font-semibold text-action hover:text-navy"
                >
                  Reset all
                </button>
              </div>
            )}
          </div>

          {roleWorkersQuery.isLoading && (
            <div className="grid gap-3">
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
                  activeFilterCount > 0 || search.trim()
                    ? 'No staff match your current search or filter options. Try clearing filters or broadcast an Urgent SOS form.'
                    : `No registered ${selectedRole.shortLabel} found in the database yet. You can still broadcast an Urgent SOS request.`
                }
                action={
                  activeFilterCount > 0 || search.trim() ? (
                    <Button variant="outline" size="sm" onClick={resetFilters}>Clear filters</Button>
                  ) : (
                    <Button variant="sos" size="sm" onClick={() => openSosForm(null)}>
                      <Siren className="h-4 w-4" /> Broadcast SOS Form
                    </Button>
                  )
                }
              />
            </Card>
          )}

          {roleWorkers.length > 0 && (
            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_390px]">
              <div className="space-y-3">
                {roleWorkers.map((person) => {
                  const active = activeWorkerId === person.id
                  const level = inferCredentialLevel(person)
                  const is24x7 = Boolean(person.available24x7)
                  const canCall = is24x7 && Boolean(person.phone?.trim())

                  return (
                    <div
                      key={person.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => updateParams({ workerId: person.id })}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          updateParams({ workerId: person.id })
                        }
                      }}
                      className={cn(
                        'group cursor-pointer rounded-2xl border p-4 text-left transition-all',
                        active ? 'border-brand/50 bg-mint/45 shadow-sm' : cn('border-line bg-white', interactiveCard),
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-3.5">
                          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-navy/10 text-sm font-bold text-navy">
                            {initials(person.name)}
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-ink group-hover:text-brand-deep">{person.name}</span>
                              {person.verified && <BadgeCheck className="h-4 w-4 shrink-0 text-action" />}
                            </div>
                            <p className="mt-0.5 text-xs text-muted">
                              {person.role} · {person.experience}{person.city ? ` · ${person.city}` : ''}
                            </p>

                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              <span
                                className={cn(
                                  'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset',
                                  level === 'certified'
                                    ? 'bg-mint text-brand-deep ring-brand/25'
                                    : 'bg-action-soft text-navy ring-navy/20',
                                )}
                              >
                                {level === 'certified' ? 'Certified' : 'Intern'}
                              </span>
                              <span
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset',
                                  is24x7
                                    ? 'bg-success-soft text-[#05603a] ring-success/25'
                                    : 'bg-canvas text-muted ring-line',
                                )}
                              >
                                {is24x7 ? <PhoneCall className="h-3 w-3" /> : <PhoneOff className="h-3 w-3" />}
                                {is24x7 ? '24/7 Available' : 'Scheduled hours'}
                              </span>
                            </div>

                            {(person.skills || []).length > 0 && (
                              <div className="mt-2.5 flex flex-wrap gap-1.5">
                                {(person.skills || []).slice(0, 4).map((skill) => (
                                  <span
                                    key={skill}
                                    className="rounded-md bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink ring-1 ring-inset ring-line"
                                  >
                                    {skill}
                                  </span>
                                ))}
                                {(person.skills || []).length > 4 && (
                                  <span className="rounded-md bg-canvas px-2 py-0.5 text-[11px] font-medium text-muted">
                                    +{(person.skills || []).length - 4} more
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Right column: Call icon (ONLY when 24/7 available) + Rating */}
                        <div className="flex shrink-0 flex-col items-end gap-2">
                          <div className="flex items-center gap-2">
                            {canCall && (
                              <a
                                href={`tel:${person.phone.replace(/\s/g, '')}`}
                                onClick={(event) => event.stopPropagation()}
                                title={`Call ${person.name} (${person.phone})`}
                                aria-label={`Call ${person.name}`}
                                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand px-3 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-brand-deep"
                              >
                                <Phone className="h-3.5 w-3.5" />
                                <span className="hidden sm:inline">Call</span>
                              </a>
                            )}
                            <div className="inline-flex items-center gap-1 rounded-lg bg-canvas px-2 py-1 text-xs font-semibold text-ink ring-1 ring-inset ring-line">
                              <Star className="h-3.5 w-3.5 fill-[#c47b16] text-[#c47b16]" />
                              {(person.ratingCount || 0) > 0 ? (
                                <span>{person.ratingAverage}</span>
                              ) : (
                                <span className="text-muted">New</span>
                              )}
                            </div>
                          </div>
                          <p className="text-[11px] text-muted">
                            {(person.ratingCount || 0) > 0
                              ? `${person.ratingCount} review${person.ratingCount === 1 ? '' : 's'}`
                              : 'No reviews yet'}
                          </p>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>

              {wide && activeWorkerId && (
                <aside className="sticky top-36 min-w-0">
                  <Card className="p-5">
                    <VerifiedStaffDetail
                      id={activeWorkerId}
                      roleMeta={selectedRole}
                      onRequest={(person) =>
                        openSosForm({
                          id: person.id,
                          name: person.name,
                          phone: person.phone,
                          available24x7: Boolean(person.available24x7),
                        })
                      }
                    />
                  </Card>
                </aside>
              )}
            </div>
          )}

          {!wide && (
            <Modal
              open={Boolean(selectedWorkerId)}
              title="Staff details"
              onClose={() => updateParams({ workerId: undefined })}
            >
              {selectedWorkerId && (
                <VerifiedStaffDetail
                  id={selectedWorkerId}
                  roleMeta={selectedRole}
                  onRequest={(person) => {
                    updateParams({ workerId: undefined })
                    openSosForm({
                      id: person.id,
                      name: person.name,
                      phone: person.phone,
                      available24x7: Boolean(person.available24x7),
                    })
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

function FilterPill({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-mint px-2.5 py-1 font-semibold text-brand-deep ring-1 ring-inset ring-brand/25">
      {label}
      <button type="button" onClick={onRemove} aria-label={`Remove ${label}`} className="rounded-full p-0.5 hover:bg-brand/15">
        <X className="h-3 w-3" />
      </button>
    </span>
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
  const is24x7 = Boolean(person.available24x7)
  const canCall = is24x7 && Boolean(person.phone?.trim())
  const expiring = person.credentialExpiry ? daysLeft(person.credentialExpiry) <= 30 : false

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
          <p className="text-xs text-muted">{person.role}{person.city ? ` · ${person.city}` : ''}</p>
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

      {/* 24/7 Availability Status */}
      <div
        className={cn(
          'mt-4 flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-semibold',
          is24x7
            ? 'border-success/30 bg-success-soft text-[#05603a]'
            : 'border-line bg-canvas text-muted',
        )}
      >
        {is24x7 ? <PhoneCall className="h-4 w-4 shrink-0" /> : <PhoneOff className="h-4 w-4 shrink-0" />}
        <span>{is24x7 ? '24/7 Available — Can contact anytime' : 'Not 24/7 available — Send a job request'}</span>
      </div>

      {/* Skills section */}
      {(person.skills || []).length > 0 && (
        <div className="mt-4">
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-muted">
            <Sparkles className="h-3.5 w-3.5 text-brand" /> Skills
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {(person.skills || []).map((skill) => (
              <span
                key={skill}
                className="rounded-lg bg-canvas px-2.5 py-1 text-xs font-medium text-ink ring-1 ring-inset ring-line"
              >
                {skill}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Profile Details */}
      <div className="mt-4">
        <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-muted">
          <ShieldCheck className="h-3.5 w-3.5 text-brand" /> Verified details
        </p>
        <dl className="mt-2 divide-y divide-line rounded-xl border border-line text-sm">
          <div className="flex justify-between gap-3 px-3.5 py-2.5">
            <dt className="text-muted">Experience</dt>
            <dd className="font-medium text-ink">{person.experience || '—'}</dd>
          </div>
          <div className="flex justify-between gap-3 px-3.5 py-2.5">
            <dt className="text-muted">Availability</dt>
            <dd className="font-medium text-ink">{person.availability || '—'}</dd>
          </div>
          <div className="flex justify-between gap-3 px-3.5 py-2.5">
            <dt className="text-muted">Qualifications</dt>
            <dd className="text-right font-medium text-ink">{(person.qualifications || []).join(', ') || '—'}</dd>
          </div>
          <div className="flex justify-between gap-3 px-3.5 py-2.5">
            <dt className="text-muted">Certificates</dt>
            <dd className="text-right font-medium text-ink">{(person.certifications || []).join(', ') || '—'}</dd>
          </div>
          {person.credentialExpiry && (
            <div className="flex justify-between gap-3 px-3.5 py-2.5">
              <dt className="text-muted">Credential expiry</dt>
              <dd className={cn('font-medium', expiring ? 'text-[#c42a2a]' : 'text-ink')}>
                {dateOnly(person.credentialExpiry)}
              </dd>
            </div>
          )}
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

      {/* Actions: Direct Call (ONLY if 24/7 available) + Send Job Role Request */}
      <div className="mt-5 rounded-2xl border border-brand/30 bg-mint/45 p-4">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-brand-deep">
          {canCall ? `${roleMeta.shortLabel} 24/7 Call & Job Request` : `Send ${roleMeta.shortLabel} Job Request`}
        </p>

        {canCall && (
          <div className="mt-2 flex items-center justify-between gap-3 rounded-xl bg-white px-3.5 py-2.5 ring-1 ring-line">
            <div className="min-w-0">
              <p className="text-[11px] text-muted">{roleMeta.shortLabel} Phone (24/7)</p>
              <p className="truncate text-sm font-semibold text-ink">{person.phone}</p>
            </div>
            <a
              href={`tel:${person.phone.replace(/\s/g, '')}`}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand-deep"
            >
              <Phone className="h-3.5 w-3.5" /> Call now
            </a>
          </div>
        )}

        <Button variant="sos" className="mt-3 w-full" onClick={() => onRequest(person)}>
          <Send className="h-4 w-4" /> Send {roleMeta.shortLabel} Job Request
        </Button>
        <p className="mt-2 text-center text-[11px] text-muted">
          {person.name} will receive this request and can apply and join directly.
        </p>
      </div>
    </div>
  )
}
