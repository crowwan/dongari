// 여러 테스트가 같이 쓰는 장부 기록 만들기와 v1 예시 데이터
import { CURRENT_SCHEMA_VERSION, type Book, type Entry, type EntryType, type Ledger, type Member, type Payer, type StoredData } from '../domain/types'
import type { LedgerRepository } from '../storage/LedgerRepository'

// [월, 종류, 이름, 금액] 목록을 입력 순 기록으로 바꾼다
export type EntrySpec = readonly [month: number, type: EntryType, name: string, amount: number]

export function entries(specs: readonly EntrySpec[]): Entry[] {
  return specs.map(([month, type, name, amount], index) => ({
    id: `e${index + 1}`,
    month,
    type,
    name,
    amount,
    createdAt: `2025-01-01T00:00:${String(index).padStart(2, '0')}.000Z`,
  }))
}

export function ledger(specs: readonly EntrySpec[], overrides: Partial<Omit<Ledger, 'entries'>> = {}): Ledger {
  return { year: 2025, carryover: 370_482, entries: entries(specs), ...overrides }
}

// 연도별 장부들을 담은 장부 하나 (기본: 지금 기록을 옮긴 첫 장부 모양 — 동아리·모임 "한랑드림")
export function book(ledgers: readonly Ledger[], overrides: Partial<Omit<Book, 'ledgers'>> = {}): Book {
  return {
    id: 'book-1',
    name: '한랑드림',
    kind: 'club',
    ledgers: Object.fromEntries(ledgers.map((item) => [String(item.year), item])),
    createdAt: '2025-01-01T00:00:00.000Z',
    ...overrides,
  }
}

// 장부 하나(book 기본값)에 연도별 장부들을 담은 저장 데이터
export function storedWith(...ledgers: Ledger[]): StoredData {
  return { schemaVersion: CURRENT_SCHEMA_VERSION, books: [book(ledgers)], settings: {} }
}

// 저장 형식 v4 칸이 모두 든 동아리 장부 (SPEC-010 1절): 회원 둘(한 분은 그만둔 달·쉬는 달·시작할 때 덜 낸 돈까지),
// 회비 표 시작 달, 2026년 월 회비, 두 분이 낸 회비 기록 하나와 엑셀에서 불러와 낸 분을 못 나눈 회비 기록 하나
export function duesBook(overrides: Partial<Omit<Book, 'ledgers'>> = {}): Book {
  const paid: Entry = {
    id: 'dues-1',
    month: 3,
    day: 5,
    type: 'income',
    name: '회비',
    amount: 40_000,
    createdAt: '2026-03-05T00:00:00.000Z',
    payers: [
      { memberId: 'm1', amount: 20_000 },
      { memberId: 'm2', amount: 20_000 },
    ],
  }
  const imported: Entry = {
    id: 'dues-2',
    month: 4,
    day: 1,
    type: 'income',
    name: '회비',
    amount: 30_000,
    createdAt: '2026-04-01T00:00:00.000Z',
    sourceText: '4월 -2명: 김도윤(1만원),이서준',
  }
  return book([{ year: 2026, carryover: 0, monthlyFee: 20_000, entries: [paid, imported] }], {
    members: [
      { id: 'm1', name: '김도윤', joined: '2026-01', off: [] },
      { id: 'm2', name: '강민지', joined: '2025-07', left: '2026-12', off: ['2026-02'], opening: -30_000 },
    ],
    dues: { startMonth: '2026-01' },
    ...overrides,
  })
}

// duesBook 하나가 든 v4 저장 데이터. 낸 분을 주면 두 분이 낸 회비 기록(dues-1, 40,000원)의 낸 분만 바꾼다
export function duesData(payers?: Payer[]): StoredData {
  const target = duesBook()
  if (payers) {
    const year = target.ledgers['2026']
    year.entries = year.entries.map((entry) => (entry.id === 'dues-1' ? { ...entry, payers } : entry))
  }
  return { schemaVersion: CURRENT_SCHEMA_VERSION, books: [target], settings: { lastBookId: target.id } }
}

// 타입은 맞지만 v4 가드(SPEC-010 1절)에 어긋나는 낸 분. duesData 에 넣으면 저장 형식 검사에서 깨진 데이터가 된다 (#172)
export const PAYERS_OFF_AMOUNT: Payer[] = [
  { memberId: 'm1', amount: 20_000 },
  { memberId: 'm2', amount: 10_000 },
] // 합 30,000원 ≠ 기록 금액 40,000원
export const PAYERS_OFF_ROSTER: Payer[] = [
  { memberId: 'm1', amount: 20_000 },
  { memberId: 'm9', amount: 20_000 },
] // m9 는 명단에 없다
export const BROKEN_PAYERS: Array<[string, Payer[]]> = [
  ['낸 분 금액 합이 기록 금액과 다름', PAYERS_OFF_AMOUNT],
  ['명단에 없는 회원 번호', PAYERS_OFF_ROSTER],
]

// 저장소에 저장된 첫 장부의 그 해 장부
export function savedLedger(repository: LedgerRepository, year: number): Ledger | undefined {
  return repository.load().data.books[0]?.ledgers[String(year)]
}

// 엑셀 14년 치를 불러온 것만 한 큰 장부 (#212, 지어낸 데이터 — 실제 엑셀이 아니다).
// 2013~2026년 내역 1,100줄·회원 33명. 회비 기록은 엑셀 글(sourceText)과 낸 분이 있고, 지출은 엑셀 내용 글이 이름이다.
// 번호는 앱처럼 UUID 모양, 적은 시각은 엑셀 불러오기처럼 기록마다 1ms 씩 늘린다
export const BIG_ENTRY_COUNT = 1_100
const BIG_MEMBER_COUNT = 33
const BIG_FIRST_YEAR = 2013
const BIG_YEAR_COUNT = 14
const BIG_SURNAMES = ['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임', '한']
const BIG_GIVEN_NAMES = ['도윤', '서준', '민지', '하은', '지호', '수아', '예준', '서연', '현우']
const BIG_EXPENSES = ['대관료', '간식비', '송년회 식대', '야유회 버스', '경조사 꽃바구니', '현수막 제작']

function bigId(kind: number, index: number): string {
  return `${String(kind).padStart(8, '0')}-0000-4000-8000-${String(index).padStart(12, '0')}`
}

function bigMember(index: number): Member {
  const member: Member = {
    id: bigId(1, index),
    // 성 11개 × 이름 9개를 엇갈려 33명 모두 다른 이름
    name: `${BIG_SURNAMES[index % BIG_SURNAMES.length]}${BIG_GIVEN_NAMES[index % BIG_GIVEN_NAMES.length]}`,
    joined: `${BIG_FIRST_YEAR + (index % 10)}-${String(1 + (index % 12)).padStart(2, '0')}`,
    off: index % 5 === 0 ? ['2020-03', '2020-04'] : [],
  }
  if (index % 7 === 0) member.left = '2024-12'
  if (index % 4 === 0) member.opening = -20_000
  return member
}

function bigFee(year: number): number {
  return year < 2020 ? 10_000 : 20_000
}

function bigEntry(index: number, year: number, members: readonly Member[]): Entry {
  const month = 1 + (index % 12)
  const dated = { id: bigId(2, index), month, day: 1 + (index % 28), createdAt: new Date(Date.UTC(2026, 10, 23, 5) + index).toISOString() }
  if (index % 3 === 0) {
    return { ...dated, type: 'expense', name: BIG_EXPENSES[index % BIG_EXPENSES.length], amount: 10_000 + (index % 50) * 1_000 }
  }
  // 회비: 한 줄에 1~4분, 한 분씩 그 해 월 회비
  const fee = bigFee(year)
  const payerCount = 1 + (index % 4)
  const payerMembers = Array.from({ length: payerCount }, (_, offset) => members[(index * 7 + offset) % members.length])
  return {
    ...dated,
    type: 'income',
    name: '회비',
    amount: fee * payerCount,
    payers: payerMembers.map((member) => ({ memberId: member.id, amount: fee })),
    sourceText: `${month}월 회비 -${payerCount}명: ${payerMembers.map((member) => `${member.name}(${fee / 10_000}만원)`).join(',')}`,
  }
}

// entryCount: 내역 줄 수 (14년에 고르게 나눈다)
function bigExcelBook(entryCount: number): Book {
  const members = Array.from({ length: BIG_MEMBER_COUNT }, (_, index) => bigMember(index))
  const ledgers: Ledger[] = Array.from({ length: BIG_YEAR_COUNT }, (_, offset) => {
    const year = BIG_FIRST_YEAR + offset
    return { year, carryover: 100_000 + offset * 10_000, monthlyFee: bigFee(year), entries: [] }
  })
  for (let index = 0; index < entryCount; index += 1) {
    const target = ledgers[Math.floor((index * BIG_YEAR_COUNT) / entryCount)]
    target.entries.push(bigEntry(index, target.year, members))
  }
  return book(ledgers, { id: bigId(3, 1), name: '한랑드림', members, dues: { startMonth: '2026-01' } })
}

// 큰 장부 하나와 복구 코드가 든 v4 저장 데이터 (entryCount 기본 1,100줄)
export function bigExcelData(recoveryCode: string, entryCount: number = BIG_ENTRY_COUNT): StoredData {
  const target = bigExcelBook(entryCount)
  return { schemaVersion: CURRENT_SCHEMA_VERSION, books: [target], settings: { lastBookId: target.id, recoveryCode } }
}

// PLANS.md 6장 예시 숫자(수입 1,777,203 / 지출 1,994,780 / 잔액 152,905)를 재현하도록 만든 1년치 기록.
// 6장에 나온 값(1·2·12월 수입, 1·2·12월 지출, 7월 지출 3줄, 수입내역 3줄)은 그대로 쓰고, 나오지 않은 달은 합계가 맞게 채웠다
export const V1_EXAMPLE_YEAR: readonly EntrySpec[] = [
  [1, 'income', '회비(14인)', 100_000],
  [1, 'income', '행사지원금', 40_806],
  [1, 'expense', '대관료', 40_000],
  [1, 'expense', '간식비', 28_340],
  [2, 'income', '회비(14인)', 390_000],
  [2, 'expense', '대관료', 40_000],
  [2, 'expense', '간식비', 31_900],
  [3, 'income', '회비(14인)', 140_000],
  [3, 'expense', '대관료', 40_000],
  [4, 'income', '회비(14인)', 140_000],
  [4, 'expense', '대관료', 40_000],
  [5, 'income', '회비(14인)', 140_000],
  [5, 'income', '행사지원금', 104_244],
  [5, 'expense', '대관료', 40_000],
  [6, 'income', '회비(14인)', 140_000],
  [6, 'income', '예금이자', 2_132],
  [7, 'income', '회비(14인)', 140_000],
  [7, 'expense', '대관료', 40_000],
  [7, 'expense', '간식비(8월)', 38_430],
  [7, 'expense', '간식비(2건)', 58_280],
  [8, 'income', '회비(14인)', 140_000],
  [8, 'expense', '대관료', 40_000],
  [9, 'income', '회비(14인)', 140_000],
  [9, 'expense', '대관료', 40_000],
  [10, 'expense', '대관료', 40_000],
  [10, 'expense', '야유회', 627_230],
  [11, 'expense', '행사비', 400_000],
  [12, 'income', '회비(14인)', 160_000],
  [12, 'income', '예금이자', 21],
  [12, 'expense', '대관료', 40_000],
  [12, 'expense', '송년회', 410_600],
]
