import { afterEach, describe, expect, it, vi } from 'vitest'
import { fromBase64, keepIdOf, openKeep, sealKeep, toBase64 } from './keepCrypto'

const CODE = 'HK7M-29QF-MX4P-8R2D'
const SAVED_AT = '2026-10-12T06:20:00.000Z'
const PLAIN = JSON.stringify({ schemaVersion: 3, books: [{ name: '한랑드림' }], settings: { recoveryCode: CODE } })

describe('SPEC-006 복구 코드 암호화', () => {
  it('AC-3 서버 이름은 64자 소문자 16진수이고 복구 코드와 다르다', async () => {
    const id = await keepIdOf(CODE)
    expect(id).toMatch(/^[0-9a-f]{64}$/)
    expect(id).not.toContain(CODE.replaceAll('-', '').toLowerCase())
  })

  it('AC-3 같은 코드면 같은 이름, 다른 코드면 다른 이름이다 (띄어쓰기·소문자는 같은 코드)', async () => {
    expect(await keepIdOf(CODE)).toBe(await keepIdOf('hk7m29qf mx4p8r2d'))
    expect(await keepIdOf(CODE)).not.toBe(await keepIdOf('HK7M-29QF-MX4P-8R2E'))
  })

  it.each([
    ['압축 기능이 없는 브라우저 (v1)', {}, 1],
    ['압축 기능이 있는 브라우저 (v2, SPEC-014)', { CompressionStream }, 2],
  ])('AC-3 올리는 본문에는 평문도 복구 코드도 없다: %s', async (_label, browser, version) => {
    const envelope = await sealKeep(CODE, PLAIN, SAVED_AT, browser)
    const body = JSON.stringify(envelope)
    expect(envelope).toEqual({ v: version, savedAt: SAVED_AT, iv: expect.any(String), data: expect.any(String) })
    expect(body).not.toContain('한랑드림')
    expect(body).not.toContain('schemaVersion')
    expect(body).not.toContain(CODE)
    expect(body).not.toContain(CODE.replaceAll('-', ''))
    // iv 는 base64 12바이트
    expect(atob(envelope.iv)).toHaveLength(12)
  })

  it('AC-3 같은 내용을 두 번 올려도 암호문이 다르다 (iv 를 매번 새로)', async () => {
    const first = await sealKeep(CODE, PLAIN, SAVED_AT)
    const second = await sealKeep(CODE, PLAIN, SAVED_AT)
    expect(first.iv).not.toBe(second.iv)
    expect(first.data).not.toBe(second.data)
  })

  it('AC-3 같은 코드로 풀면 원래 글자로 돌아온다', async () => {
    const envelope = await sealKeep(CODE, PLAIN, SAVED_AT)
    expect(await openKeep('hk7m 29qf mx4p 8r2d', envelope)).toBe(PLAIN)
  })

  it('다른 코드로 풀거나 암호문이 바뀌었으면 undefined', async () => {
    const envelope = await sealKeep(CODE, PLAIN, SAVED_AT)
    expect(await openKeep('HK7M-29QF-MX4P-8R2E', envelope)).toBeUndefined()
    expect(await openKeep(CODE, { ...envelope, data: btoa('broken data') })).toBeUndefined()
    expect(await openKeep(CODE, { ...envelope, iv: '%%%' })).toBeUndefined()
  })
})

describe('SPEC-006 큰 보관본 (몇 년치 기록, 1MB 상한 가까이)', () => {
  it('300KB 넘는 바이트도 base64 로 바꾸고 되돌린다 (함수 인자 수 한도에 걸리지 않게)', () => {
    const bytes = Uint8Array.from({ length: 400_000 }, (_, index) => index % 256)
    const text = toBase64(bytes)
    expect(text).toHaveLength(Math.ceil(bytes.length / 3) * 4)
    expect(fromBase64(text)).toEqual(bytes)
  })

  it('600KB 평문도 암호화했다가 같은 코드로 풀면 원래 글자다', async () => {
    const plain = JSON.stringify({ entries: 'ㄱ가a'.repeat(100_000) })
    expect(new TextEncoder().encode(plain).length).toBeGreaterThan(600_000)
    const envelope = await sealKeep(CODE, plain, SAVED_AT)
    expect(await openKeep(CODE, envelope)).toBe(plain)
  })
})

describe('SPEC-014 보관본 압축 (겉봉투 v2)', () => {
  // 같은 줄이 많은 장부 글 (실제 장부처럼 칸 이름·회비 글이 되풀이된다)
  const LEDGER_TEXT = JSON.stringify({
    schemaVersion: 4,
    books: [{ name: '꽃동아리', entries: Array.from({ length: 300 }, (_, index) => ({ id: `e${index}`, month: (index % 12) + 1, type: 'income', name: '회비', amount: 10_000 })) }],
    settings: { recoveryCode: CODE },
  })
  const dataBytes = (data: string) => fromBase64(data).length

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('AC-1 압축 기능이 있으면 글을 gzip 으로 줄인 뒤 잠가 v2 이고, 칸은 v1 과 같다', async () => {
    const v2 = await sealKeep(CODE, LEDGER_TEXT, SAVED_AT, { CompressionStream })
    const v1 = await sealKeep(CODE, LEDGER_TEXT, SAVED_AT, {})

    expect(Object.keys(v2).sort()).toEqual(['data', 'iv', 'savedAt', 'v'])
    expect(v2).toMatchObject({ v: 2, savedAt: SAVED_AT })
    // AES-GCM 은 글 길이 + 16바이트 → v1 암호문은 글 그대로의 크기, v2 는 그보다 훨씬 작다
    expect(dataBytes(v1.data)).toBe(new TextEncoder().encode(LEDGER_TEXT).length + 16)
    expect(dataBytes(v2.data)).toBeLessThan(dataBytes(v1.data) / 5)
  })

  it('AC-1 v2 를 같은 코드로 풀면 원래 글과 똑같다 (한글·큰 글도)', async () => {
    const big = JSON.stringify({ entries: 'ㄱ가a'.repeat(100_000) })
    for (const plain of [PLAIN, LEDGER_TEXT, big]) {
      const envelope = await sealKeep(CODE, plain, SAVED_AT, { CompressionStream })
      expect(envelope.v).toBe(2)
      expect(await openKeep('hk7m 29qf mx4p 8r2d', envelope)).toBe(plain)
    }
  })

  it('AC-2 압축 기능이 없는 브라우저는 지금처럼 v1 이고, 풀면 같은 글이다', async () => {
    const envelope = await sealKeep(CODE, LEDGER_TEXT, SAVED_AT, {})

    expect(envelope.v).toBe(1)
    expect(await openKeep(CODE, envelope)).toBe(LEDGER_TEXT)
  })

  it('AC-2 따로 주지 않으면 이 브라우저의 압축 기능을 본다: 있으면 v2, 없으면 v1', async () => {
    expect((await sealKeep(CODE, PLAIN, SAVED_AT)).v).toBe(2)

    vi.stubGlobal('CompressionStream', undefined)
    const withoutGzip = await sealKeep(CODE, PLAIN, SAVED_AT)

    expect(withoutGzip.v).toBe(1)
    expect(await openKeep(CODE, withoutGzip)).toBe(PLAIN)
  })

  it('v1·v2 가 섞여 있어도 각자 자기 v 를 보고 푼다', async () => {
    const envelopes = [await sealKeep(CODE, PLAIN, SAVED_AT, {}), await sealKeep(CODE, LEDGER_TEXT, SAVED_AT, { CompressionStream })]

    expect(envelopes.map(({ v }) => v)).toEqual([1, 2])
    expect(await Promise.all(envelopes.map((envelope) => openKeep(CODE, envelope)))).toEqual([PLAIN, LEDGER_TEXT])
  })

  it('망가진 v2 (풀었더니 gzip 이 아님)·다른 코드·바뀐 암호문은 풀 수 없는 보관본과 같다 (undefined)', async () => {
    const plainV1 = await sealKeep(CODE, PLAIN, SAVED_AT, {})
    const gzipV2 = await sealKeep(CODE, PLAIN, SAVED_AT, { CompressionStream })

    expect(await openKeep(CODE, { ...plainV1, v: 2 })).toBeUndefined()
    expect(await openKeep('HK7M-29QF-MX4P-8R2E', gzipV2)).toBeUndefined()
    expect(await openKeep(CODE, { ...gzipV2, data: btoa('broken data') })).toBeUndefined()
  })

  it('압축 기능이 있어도 압축하다 실패하면(앱 안 웹뷰 등) 압축 없이 v1 으로 잠그고, 풀면 같은 글이다', async () => {
    // 압축 기능은 있지만 쓰기에서 던지는 브라우저
    class WriteFailingGzip {
      readonly readable = new ReadableStream<Uint8Array<ArrayBuffer>>()
      readonly writable = new WritableStream<BufferSource>({
        write() {
          throw new Error('압축하지 못했어요')
        },
      })
    }
    // 만들기부터 던지는 브라우저
    class ConstructFailingGzip extends WriteFailingGzip {
      constructor() {
        super()
        throw new Error('압축 기능을 쓸 수 없어요')
      }
    }

    for (const Gzip of [WriteFailingGzip, ConstructFailingGzip]) {
      const envelope = await sealKeep(CODE, LEDGER_TEXT, SAVED_AT, { CompressionStream: Gzip })

      expect(envelope.v).toBe(1)
      expect(await openKeep(CODE, envelope)).toBe(LEDGER_TEXT)
    }
  })

  it('풀 때 압축 풀기 기능이 없으면(예전 브라우저) v2 는 풀 수 없는 보관본과 같다', async () => {
    const envelope = await sealKeep(CODE, PLAIN, SAVED_AT, { CompressionStream })
    vi.stubGlobal('DecompressionStream', undefined)

    expect(await openKeep(CODE, envelope)).toBeUndefined()
  })
})
