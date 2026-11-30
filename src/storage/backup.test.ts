import { describe, expect, it } from 'vitest'
import type { Book, Entry, Ledger, StoredData } from '../domain/types'
import { BIG_ENTRY_COUNT, bigExcelData, book, duesBook } from '../test/ledgerFixtures'
import { createBackup, createKeepText, readBackup } from './backup'
import { FIRST_BOOK_ID } from './migrate'
import { createEmptyData } from './schema'

function ledger(year: number, entryCount: number): Ledger {
  return {
    year,
    carryover: 100_000,
    entries: Array.from({ length: entryCount }, (_, index): Entry => ({
      id: `${year}-${index}`,
      month: 3,
      type: 'income',
      name: '회비',
      amount: 10_000,
      createdAt: `${year}-03-01T00:00:00.000Z`,
    })),
  }
}

function storedWithBooks(...books: Book[]): StoredData {
  return {
    ...createEmptyData(),
    books,
    settings: { lastChangedAt: '2026-10-01T00:00:00.000Z', lastBackupAt: '2026-09-01T00:00:00.000Z', lastBookId: books[0]?.id },
  }
}

function storedWith(...ledgers: Ledger[]): StoredData {
  return storedWithBooks(book(ledgers))
}

// 폰의 현지 시각 2026-10-06 오전 (실행 환경 시간대와 상관없이 현지 날짜로 만든다)
const NOW = new Date(2026, 9, 6, 8, 30)

// 파일에 담기는 데이터: 마지막 백업 시각만 파일을 만든 시각으로 바뀐다
function withBackupAt(data: StoredData, now: Date): StoredData {
  return { ...data, settings: { ...data.settings, lastBackupAt: now.toISOString() } }
}

describe('SPEC-002·SPEC-005 백업 파일 만들기', () => {
  it('SPEC-006 v2.6 파일 이름은 앱 이름(우리 장부)과 오늘 날짜가 붙은 우리장부-기록-YYYY-MM-DD.txt 이다', () => {
    expect(createBackup(storedWith(ledger(2026, 1)), NOW).fileName).toBe('우리장부-기록-2026-10-06.txt')
  })

  it('한 자리 월·일은 0 을 붙인다', () => {
    expect(createBackup(createEmptyData(), new Date(2026, 0, 5)).fileName).toBe('우리장부-기록-2026-01-05.txt')
  })

  it('내용은 전체 저장 데이터(모든 장부)이고 사람이 열어도 읽히게 줄을 나눈다 (AC-8)', () => {
    const data = storedWith(ledger(2025, 2), ledger(2026, 1))
    const { text } = createBackup(data, NOW)

    expect(JSON.parse(text)).toEqual(withBackupAt(data, NOW))
    expect(text).toContain('\n  "schemaVersion": 4')
  })

  it('파일의 마지막 백업 시각은 그 파일을 만든 시각이다', () => {
    const { text } = createBackup(storedWith(ledger(2026, 1)), NOW)

    expect(JSON.parse(text).settings.lastBackupAt).toBe(NOW.toISOString())
  })

  it('파일을 만들어도 기기 데이터의 마지막 백업 시각은 바꾸지 않는다', () => {
    const data = storedWith(ledger(2026, 1))

    createBackup(data, NOW)

    expect(data.settings.lastBackupAt).toBe('2026-09-01T00:00:00.000Z')
  })
})

describe('SPEC-002·SPEC-005 백업 파일 읽기', () => {
  it('AC-3 만든 백업 파일을 다시 읽으면 같은 데이터가 된다', () => {
    const data = storedWith(ledger(2025, 2), ledger(2026, 3))

    const result = readBackup(createBackup(data, NOW).text)

    expect(result).toEqual({
      ok: true,
      data: withBackupAt(data, NOW),
      summary: { bookCount: 1, entryCount: 5 },
    })
  })

  it('날짜(일)가 있는 기록도 그대로 다시 읽힌다 (v2.2)', () => {
    const dated = ledger(2026, 2)
    const data = storedWith({ ...dated, entries: [{ ...dated.entries[0], day: 7 }, dated.entries[1]] })

    const result = readBackup(createBackup(data, NOW).text)

    expect(result.ok && result.data.books[0]?.ledgers['2026']?.entries.map((entry) => entry.day)).toEqual([7, undefined])
  })

  it('SPEC-005 AC-8 장부 여러 개가 든 백업 파일을 다시 읽으면 모든 장부가 그대로 돌아온다', () => {
    const data = storedWithBooks(
      book([ledger(2025, 2), ledger(2026, 3)]),
      book([ledger(2026, 4)], { id: 'book-2', name: '우리집 가계부', kind: 'household' }),
    )

    const result = readBackup(createBackup(data, NOW).text)

    expect(result).toEqual({ ok: true, data: withBackupAt(data, NOW), summary: { bookCount: 2, entryCount: 9 } })
  })

  it('SPEC-005 AC-8 날짜(일) 칸이 생기기 전(v2.1) 앱이 만든 백업 파일을 장부 하나(동아리·모임)로 읽는다', () => {
    // v2.1.0 이 만든 파일 내용 그대로 (기록에 day 가 없다)
    const v21File = `{
  "schemaVersion": 2,
  "ledgers": {
    "2026": {
      "year": 2026,
      "clubName": "한랑드림",
      "carryover": 370482,
      "entries": [
        { "id": "a", "month": 10, "type": "expense", "name": "대관료", "amount": 40000, "createdAt": "2026-10-02T01:00:00.000Z" }
      ]
    }
  },
  "settings": { "lastBackupAt": "2026-10-06T00:00:00.000Z" }
}`

    const result = readBackup(v21File)

    expect(result).toEqual({
      ok: true,
      data: {
        schemaVersion: 4,
        books: [
          {
            id: FIRST_BOOK_ID,
            name: '한랑드림',
            kind: 'club',
            ledgers: {
              '2026': {
                year: 2026,
                carryover: 370482,
                entries: [{ id: 'a', month: 10, type: 'expense', name: '대관료', amount: 40000, createdAt: '2026-10-02T01:00:00.000Z' }],
              },
            },
            createdAt: expect.any(String),
          },
        ],
        settings: { lastBackupAt: '2026-10-06T00:00:00.000Z', lastBookId: FIRST_BOOK_ID },
      },
      summary: { bookCount: 1, entryCount: 1 },
    })
  })

  it('장부가 없는 백업 파일도 읽는다 (요약은 비어 있음)', () => {
    expect(readBackup(createBackup(createEmptyData(), NOW).text)).toEqual({
      ok: true,
      data: withBackupAt(createEmptyData(), NOW),
      summary: { bookCount: 0, entryCount: 0 },
    })
  })

  it.each([
    ['JSON 이 깨짐', '{"schemaVersion": 2,'],
    ['빈 파일', ''],
    ['그냥 글자', '안녕하세요'],
  ])('AC-4 깨진 파일은 broken 으로 거부한다: %s', (_label, text) => {
    expect(readBackup(text)).toEqual({ ok: false, reason: 'broken' })
  })

  it.each([
    ['다른 앱의 JSON', JSON.stringify({ name: '가계부', items: [] })],
    ['schemaVersion 이 없음', JSON.stringify({ books: [], settings: {} })],
    ['현재 버전인데 형식이 틀림', JSON.stringify({ schemaVersion: 4, books: {}, settings: {} })],
    ['SPEC-010 이전 버전(v3)인데 형식이 틀림', JSON.stringify({ schemaVersion: 3, books: {}, settings: {} })],
    ['이전 버전(v2)인데 형식이 틀림', JSON.stringify({ schemaVersion: 2, ledgers: [], settings: {} })],
    ['금액 범위를 벗어난 기록', JSON.stringify(storedWith({ ...ledger(2026, 1), entries: [{ ...ledger(2026, 1).entries[0], amount: 0 }] }))],
    ['그 달에 없는 날짜의 기록 (3월 32일)', JSON.stringify(storedWith({ ...ledger(2026, 1), entries: [{ ...ledger(2026, 1).entries[0], day: 32 }] }))],
    ['JSON 배열', '[]'],
  ])('AC-4 형식이 다른 파일은 not-backup 으로 거부한다: %s', (_label, text) => {
    expect(readBackup(text)).toEqual({ ok: false, reason: 'not-backup' })
  })

  it('AC-4 앱보다 높은 버전 파일은 newer-version 으로 거부한다', () => {
    const newer = JSON.stringify({ schemaVersion: 5, books: [], settings: {} })

    expect(readBackup(newer)).toEqual({ ok: false, reason: 'newer-version' })
  })
})

describe('SPEC-010 기록 파일 v4', () => {
  it('AC-3 기록 파일은 v4 로 만들고, 회원 명단·회비 표 시작 달·월 회비·낸 분·엑셀 글이 그대로 다시 읽힌다', () => {
    const data = storedWithBooks(duesBook())
    const { text } = createBackup(data, NOW)

    expect(JSON.parse(text)).toMatchObject({ schemaVersion: 4 })
    expect(readBackup(text)).toEqual({ ok: true, data: withBackupAt(data, NOW), summary: { bookCount: 1, entryCount: 2 } })
  })

  it('AC-3 v3 기록 파일(v2.7 앱이 만든 것)을 불러오면 v4 로 옮겨 열리고 장부·기록·이월금은 그대로다', () => {
    const data = storedWithBooks(
      book([ledger(2025, 2), ledger(2026, 3)]),
      book([ledger(2026, 1)], { id: 'book-2', name: '우리집 가계부', kind: 'household' }),
    )
    const v3File = JSON.stringify({ ...withBackupAt(data, NOW), schemaVersion: 3 }, null, 2)

    expect(readBackup(v3File)).toEqual({ ok: true, data: withBackupAt(data, NOW), summary: { bookCount: 2, entryCount: 6 } })
  })

  it('AC-2 낸 분 금액 합이 기록 금액과 다른 기록 파일은 형식이 다른 파일로 본다', () => {
    // 40,000원 기록에 낸 분은 한 분 20,000원뿐
    const wrongSum: Entry = {
      id: 'dues-1',
      month: 3,
      type: 'income',
      name: '회비',
      amount: 40_000,
      createdAt: '2026-03-05T00:00:00.000Z',
      payers: [{ memberId: 'm1', amount: 20_000 }],
    }
    const broken = storedWithBooks({ ...duesBook(), ledgers: { '2026': { year: 2026, carryover: 0, entries: [wrongSum] } } })

    expect(readBackup(JSON.stringify(broken))).toEqual({ ok: false, reason: 'not-backup' })
  })
})

describe('SPEC-006 #212 자동으로 지키기 보관본 글', () => {
  const CODE = 'HK7M-29QF-MX4P-8R2D'
  const utf8Bytes = (text: string) => new TextEncoder().encode(text).byteLength

  it('보관본 글에는 들여쓰기·줄바꿈이 없다', () => {
    const text = createKeepText(bigExcelData(CODE), NOW)

    expect(text).not.toContain('\n')
    expect(text).toBe(JSON.stringify(JSON.parse(text)))
  })

  it('같은 데이터에서 기록 파일보다 작다', () => {
    const data = bigExcelData(CODE)

    expect(utf8Bytes(createKeepText(data, NOW))).toBeLessThan(utf8Bytes(createBackup(data, NOW).text))
  })

  it('readBackup 으로 읽으면 기록 파일과 같은 데이터다 (모든 장부 + 복구 코드, 마지막 백업 시각은 보관한 때)', () => {
    const data = bigExcelData(CODE)

    const kept = readBackup(createKeepText(data, NOW))

    expect(kept).toEqual(readBackup(createBackup(data, NOW).text))
    expect(kept).toEqual({ ok: true, data: withBackupAt(data, NOW), summary: { bookCount: 1, entryCount: BIG_ENTRY_COUNT } })
  })

  it('보관본 글을 만들어도 기기 데이터의 마지막 백업 시각은 바꾸지 않는다', () => {
    const data = storedWith(ledger(2026, 1))

    createKeepText(data, NOW)

    expect(data.settings.lastBackupAt).toBe('2026-09-01T00:00:00.000Z')
  })
})

describe('SPEC-006 백업 파일의 복구 코드', () => {
  it('AC-7 백업 파일에 복구 코드가 들어가고, 읽으면 같은 코드다', () => {
    const data: StoredData = { ...storedWith(ledger(2026, 1)), settings: { recoveryCode: 'HK7M-29QF-MX4P-8R2D' } }
    const { text } = createBackup(data, NOW)

    expect(JSON.parse(text).settings.recoveryCode).toBe('HK7M-29QF-MX4P-8R2D')
    const read = readBackup(text)
    expect(read.ok && read.data.settings.recoveryCode).toBe('HK7M-29QF-MX4P-8R2D')
  })
})
