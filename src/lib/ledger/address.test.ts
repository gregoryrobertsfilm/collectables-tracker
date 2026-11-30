import { describe, expect, it } from 'vitest'
import { EMPTY_DB, type Db } from '../../data/types'
import {
  MEASURES,
  chartWindow,
  defaultMoneyView,
  measureValue,
  moneyAddress,
  moneyQuery,
  periodOfPoint,
  pointInPeriod,
  readMoneyView,
  shownMeasure,
  switchKind,
  type KnownIds,
  type MoneyView,
} from './address'
import { NO_FILTER, series, type Period, type SeriesPoint } from './ledger'

const TODAY = '2026-11-30'
const read = (query: string, known?: KnownIds) => readMoneyView(new URLSearchParams(query), TODAY, known)
const KNOWN: KnownIds = { platformIds: new Set(['ebay-id', 'vinted-id']), brandIds: new Set(['thrilljoy-id']) }

describe('reading the Money view from the address bar', () => {
  it('opens on this month, no filter, net received by month when nothing is given', () => {
    expect(read('')).toEqual({ period: { kind: 'month', month: '2026-11' }, filter: NO_FILTER, measure: 'net', by: 'month' })
    expect(read('')).toEqual(defaultMoneyView(TODAY))
  })

  it('reads every part', () => {
    expect(read('p=2025-03&site=ebay-id&brand=thrilljoy-id&owner=kaitlyn&chart=spent&by=year', KNOWN)).toEqual({
      period: { kind: 'month', month: '2025-03' },
      filter: { platformId: 'ebay-id', brandId: 'thrilljoy-id', bucket: 'kaitlyn' },
      measure: 'spent',
      by: 'year',
    })
    expect(read('p=2025').period).toEqual({ kind: 'year', year: '2025' })
    expect(read('p=all').period).toEqual({ kind: 'all' })
    expect(read('chart=bottom').measure).toBe('bottom')
  })

  it('falls back to the default for anything it cannot read, and never throws', () => {
    const nonsense = [
      'p=',
      'p=2026-13',
      'p=2026-00',
      'p=2026-1',
      'p=26',
      'p=November',
      'p=2026-11-30',
      'p=ALL',
      'p=%00',
      'p=2026-11&p=2025',
      'owner=',
      'owner=nobody',
      'owner=For%20sale',
      'owner=__proto__',
      'chart=',
      'chart=profit',
      'chart=constructor',
      'by=',
      'by=week',
      'by=YEAR',
      'site=',
      'brand=',
      '%',
      '&&&=&',
      'p[]=1&owner[]=greg',
      '🙂=🙂',
    ]
    for (const query of nonsense) {
      // (When "p" is given twice the first one counts; here that is this month, the default.)
      expect(read(query, KNOWN), query).toEqual(defaultMoneyView(TODAY))
    }
  })

  it('keeps the good parts when one part is bad', () => {
    expect(read('p=nonsense&owner=greg&chart=bottom')).toEqual({ ...defaultMoneyView(TODAY), filter: { ...NO_FILTER, bucket: 'greg' }, measure: 'bottom' })
  })

  it('ignores a site or brand that no longer exists, when it is told which exist', () => {
    expect(read('site=gone&brand=gone', KNOWN).filter).toEqual(NO_FILTER)
    expect(read('site=vinted-id&brand=gone', KNOWN).filter).toEqual({ ...NO_FILTER, platformId: 'vinted-id' })
    // Without the list (data not read yet) the ids are taken as they are.
    expect(read('site=gone&brand=gone').filter).toEqual({ platformId: 'gone', brandId: 'gone', bucket: null })
  })

  it('accepts odd but well-formed periods without trouble', () => {
    expect(read('p=0000').period).toEqual({ kind: 'year', year: '0000' })
    expect(read('p=9999-12').period).toEqual({ kind: 'month', month: '9999-12' })
  })
})

describe('writing the Money view to the address bar', () => {
  it('leaves out everything that is the default', () => {
    expect(moneyQuery(defaultMoneyView(TODAY), TODAY)).toBe('')
    expect(moneyAddress(defaultMoneyView(TODAY), TODAY)).toBe('/money')
  })

  it('writes what differs', () => {
    const view: MoneyView = { period: { kind: 'year', year: '2026' }, filter: { platformId: 'ebay-id', brandId: null, bucket: 'for_sale' }, measure: 'bottom', by: 'year' }
    expect(moneyAddress(view, TODAY)).toBe('/money?p=2026&site=ebay-id&owner=for_sale&chart=bottom&by=year')
    expect(moneyAddress({ ...defaultMoneyView(TODAY), period: { kind: 'all' } }, TODAY)).toBe('/money?p=all')
    expect(moneyAddress({ ...defaultMoneyView(TODAY), period: { kind: 'month', month: '2026-10' } }, TODAY)).toBe('/money?p=2026-10')
  })

  it('escapes ids that hold awkward characters, and reads them back', () => {
    const view: MoneyView = { ...defaultMoneyView(TODAY), filter: { platformId: 'a&b=c d', brandId: 'é/?#', bucket: null } }
    expect(read(moneyQuery(view, TODAY))).toEqual(view)
  })

  it('reads back exactly what it wrote, for every combination', () => {
    const periods: Period[] = [{ kind: 'all' }, { kind: 'year', year: '2026' }, { kind: 'year', year: '2019' }, { kind: 'month', month: '2026-11' }, { kind: 'month', month: '2025-01' }]
    for (const period of periods)
      for (const platformId of [null, 'ebay-id'])
        for (const brandId of [null, 'thrilljoy-id'])
          for (const bucket of [null, 'for_sale', 'greg', 'kaitlyn'] as const)
            for (const measure of MEASURES)
              for (const by of ['month', 'year'] as const) {
                const view: MoneyView = { period, filter: { platformId, brandId, bucket }, measure, by }
                expect(read(moneyQuery(view, TODAY), KNOWN)).toEqual(view)
              }
  })
})

describe('switching between Month, Year and All time', () => {
  const month = (text: string): Period => ({ kind: 'month', month: text })
  const year = (text: string): Period => ({ kind: 'year', year: text })

  it('stays put when the kind does not change', () => {
    expect(switchKind(month('2025-03'), 'month', TODAY)).toEqual(month('2025-03'))
    expect(switchKind(year('2025'), 'year', TODAY)).toEqual(year('2025'))
  })

  it('a month becomes its year', () => {
    expect(switchKind(month('2025-03'), 'year', TODAY)).toEqual(year('2025'))
  })

  it('a year becomes its December, or this month when it is this year', () => {
    expect(switchKind(year('2025'), 'month', TODAY)).toEqual(month('2025-12'))
    expect(switchKind(year('2026'), 'month', TODAY)).toEqual(month('2026-11'))
  })

  it('all time becomes this month or this year, and anything becomes all time', () => {
    expect(switchKind({ kind: 'all' }, 'month', TODAY)).toEqual(month('2026-11'))
    expect(switchKind({ kind: 'all' }, 'year', TODAY)).toEqual(year('2026'))
    expect(switchKind(month('2025-03'), 'all', TODAY)).toEqual({ kind: 'all' })
  })
})

describe('what the chart measures', () => {
  it('falls back to net received while a filter is on', () => {
    expect(shownMeasure('bottom', NO_FILTER)).toBe('bottom')
    expect(shownMeasure('spent', NO_FILTER)).toBe('spent')
    expect(shownMeasure('bottom', { ...NO_FILTER, bucket: 'greg' })).toBe('net')
    expect(shownMeasure('spent', { ...NO_FILTER, platformId: 'x' })).toBe('net')
    expect(shownMeasure('net', { ...NO_FILTER, brandId: 'x' })).toBe('net')
  })

  it('reads the right amount from a month, straight from the ledger', () => {
    const db: Db = {
      ...EMPTY_DB,
      expenses: [{ id: 'e1', spent_on: '2026-11-02', description: 'Tape', amount_cents: 500, note: null, created_at: '2026-11-02T10:00:00Z' }],
      purchases: [{ id: 'p1', code: 'AP-001', bought_on: '2026-11-03', source: 'Shop', total_cents: 4200, note: null, created_at: '2026-11-03T10:00:00Z' }],
    }
    const [point] = series(db, [], NO_FILTER, 'month', TODAY)
    expect(point.key).toBe('2026-11')
    expect(measureValue(point, 'net')).toBe(0)
    expect(measureValue(point, 'bottom')).toBe(-500)
    expect(measureValue(point, 'spent')).toBe(4200)
    const [filtered] = series(db, [], { ...NO_FILTER, bucket: 'greg' }, 'month', TODAY)
    expect(measureValue(filtered, 'net')).toBe(0)
    expect(measureValue(filtered, 'bottom')).toBeNull()
    expect(measureValue(filtered, 'spent')).toBeNull()
  })
})

describe('which bars belong to the period on screen', () => {
  it('a month picks out itself and the year that holds it', () => {
    const period: Period = { kind: 'month', month: '2026-11' }
    expect(pointInPeriod('2026-11', period)).toBe(true)
    expect(pointInPeriod('2026', period)).toBe(true)
    expect(pointInPeriod('2026-10', period)).toBe(false)
    expect(pointInPeriod('2025-11', period)).toBe(false)
    expect(pointInPeriod('2025', period)).toBe(false)
  })

  it('a year picks out itself and each of its months', () => {
    const period: Period = { kind: 'year', year: '2026' }
    expect(pointInPeriod('2026', period)).toBe(true)
    expect(pointInPeriod('2026-01', period)).toBe(true)
    expect(pointInPeriod('2025-12', period)).toBe(false)
    expect(pointInPeriod('2027', period)).toBe(false)
  })

  it('all time picks out everything', () => {
    expect(pointInPeriod('2026-11', { kind: 'all' })).toBe(true)
    expect(pointInPeriod('1999', { kind: 'all' })).toBe(true)
  })

  it('turns a bar back into a period', () => {
    expect(periodOfPoint('2026-11')).toEqual({ kind: 'month', month: '2026-11' })
    expect(periodOfPoint('2026')).toEqual({ kind: 'year', year: '2026' })
    expect(periodOfPoint('all')).toBeNull()
    expect(periodOfPoint('junk')).toBeNull()
  })
})

describe('which months the chart shows', () => {
  // January 2024 to November 2026: 35 months.
  const months: Array<Pick<SeriesPoint, 'key'>> = []
  for (let year = 2024; year <= 2026; year++) for (let month = 1; month <= (year === 2026 ? 11 : 12); month++) months.push({ key: `${year}-${String(month).padStart(2, '0')}` })
  const keys = (points: Array<{ key: string }>) => points.map((point) => point.key)

  it('the last twelve by default', () => {
    const window = chartWindow(months, { kind: 'month', month: '2026-11' }, 'month', false)
    expect(keys(window.shown)).toEqual(['2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'])
    expect(window).toMatchObject({ hidden: 23, range: 'recent', year: null })
    expect(chartWindow(months, { kind: 'all' }, 'month', false).range).toBe('recent')
    // This year so far is wholly inside the last twelve months.
    expect(chartWindow(months, { kind: 'year', year: '2026' }, 'month', false).range).toBe('recent')
  })

  it('the calendar year of an older month or year, so the period on screen is always in view', () => {
    const older = chartWindow(months, { kind: 'month', month: '2025-03' }, 'month', false)
    expect(keys(older.shown)).toEqual(months.filter((point) => point.key.startsWith('2025')).map((point) => point.key))
    expect(older).toMatchObject({ hidden: 23, range: 'year', year: '2025' })
    // 2025 is only partly inside the last twelve months (its December), so the whole year is shown.
    expect(chartWindow(months, { kind: 'year', year: '2025' }, 'month', false)).toMatchObject({ range: 'year', year: '2025' })
    expect(keys(chartWindow(months, { kind: 'year', year: '2024' }, 'month', false).shown)).toHaveLength(12)
  })

  it('the last twelve when the period is outside everything recorded', () => {
    expect(chartWindow(months, { kind: 'month', month: '2019-05' }, 'month', false).range).toBe('recent')
    expect(chartWindow(months, { kind: 'year', year: '2030' }, 'month', false).range).toBe('recent')
  })

  it('everything for "Show all", for years, and when there are twelve or fewer', () => {
    expect(chartWindow(months, { kind: 'month', month: '2025-03' }, 'month', true)).toMatchObject({ hidden: 0, range: 'all' })
    expect(chartWindow(months, { kind: 'month', month: '2025-03' }, 'month', true).shown).toHaveLength(35)
    expect(chartWindow(months, { kind: 'year', year: '2024' }, 'year', false).shown).toHaveLength(35)
    expect(chartWindow(months.slice(0, 12), { kind: 'all' }, 'month', false)).toMatchObject({ hidden: 0, range: 'all' })
    expect(chartWindow([], { kind: 'all' }, 'month', false)).toEqual({ shown: [], hidden: 0, range: 'all', year: null })
  })
})
