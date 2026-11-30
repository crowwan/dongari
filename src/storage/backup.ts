// 백업 파일 만들기·읽기 (SPEC-002 백업). 파일 하나에 전체 저장 데이터(모든 장부, SPEC-005)를 담는다
import { totalEntryCount } from '../domain/book'
import type { StoredData } from '../domain/types'
import { migrate, NewerSchemaError } from './migrate'

export interface BackupFile {
  fileName: string
  text: string
}

// 불러오기 확인 창에 보여 줄 요약 ("장부 2개, 기록 128건으로 바꿀까요?", SPEC-005)
export interface BackupSummary {
  bookCount: number // 장부 수
  entryCount: number // 모든 장부·연도의 기록 수
}

// 읽지 못한 이유
// - broken: JSON 이 아니다 (깨졌거나 빈 파일)
// - not-backup: JSON 이지만 이 앱의 백업 형식이 아니다
// - newer-version: 이 앱보다 새 버전 앱이 만든 파일 (앱을 다시 열어 새 버전으로 바꿔야 함)
export type BackupReadFailure = 'broken' | 'not-backup' | 'newer-version'

export type BackupReadResult =
  | { ok: true; data: StoredData; summary: BackupSummary }
  | { ok: false; reason: BackupReadFailure }

function twoDigits(value: number): string {
  return String(value).padStart(2, '0')
}

// 파일 이름 날짜는 폰의 오늘 날짜(현지 시각)
function localDate(now: Date): string {
  return `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}`
}

// 파일·보관본에 담는 데이터: 전체 저장 데이터에 마지막 백업 시각만 만든 때로.
// 새 폰에서 불러온 직후 백업 안내가 뜨지 않게 (SPEC-002 #38). 기기 데이터는 바꾸지 않는다
function backupContents(data: StoredData, now: Date): StoredData {
  return { ...data, settings: { ...data.settings, lastBackupAt: now.toISOString() } }
}

// 확장자는 .txt: 안드로이드 크롬·삼성 인터넷은 .json 파일을 공유 화면으로 보내지 않는다 (SPEC-002 변경 이력 #8).
// 내용은 JSON 이고, 메모 앱으로 열어도 읽히게 두 칸 들여쓰기로 줄을 나눈다.
// 기기의 마지막 백업은 보내기에 성공했을 때만 남긴다
export function createBackup(data: StoredData, now: Date): BackupFile {
  return {
    // 앱 이름 기준 (SPEC-005 "우리 장부") + 화면 말 "기록 파일" (SPEC-006 v2.6). 파일 이름이라 띄어쓰기 없이.
    // 불러오기는 파일 이름을 보지 않아 예전 이름(우리장부-백업-…)도 그대로 열린다
    fileName: `우리장부-기록-${localDate(now)}.txt`,
    text: JSON.stringify(backupContents(data, now), null, 2),
  }
}

// 자동으로 지키기 보관본에 넣는 글 (SPEC-006, #212): 기록 파일과 같은 데이터를 들여쓰기·줄바꿈 없는 JSON 으로.
// 사람이 열어 보지 않는 암호문이라 줄을 나눌 까닭이 없고, 들여쓰기가 크기를 두 배 가까이 늘려 큰 장부가 1MB 를 넘었다.
// 읽기는 기록 파일과 같은 readBackup 이라 예전 앱·꺼내기·들여다보기도 그대로 읽는다
export function createKeepText(data: StoredData, now: Date): string {
  return JSON.stringify(backupContents(data, now))
}

function summarize(data: StoredData): BackupSummary {
  return { bookCount: data.books.length, entryCount: totalEntryCount(data) }
}

// 백업 파일 글자를 검증해 저장 데이터로 만든다. 낮은 버전 파일은 저장소와 같은 마이그레이션을 거친다
// (이전 버전(v2) 파일은 장부 하나로, SPEC-005 AC-8)
export function readBackup(text: string): BackupReadResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'broken' }
  }
  try {
    const data = migrate(raw)
    return { ok: true, data, summary: summarize(data) }
  } catch (error) {
    if (error instanceof NewerSchemaError) return { ok: false, reason: 'newer-version' }
    return { ok: false, reason: 'not-backup' }
  }
}
