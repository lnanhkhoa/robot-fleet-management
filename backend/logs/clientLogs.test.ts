import { describe, expect, test } from 'vitest'
import type { ClientLogLineData } from '../database/models/ClientLogLine'
import { formatLogLine, parseLogLine } from './clientLogs'

const CONNECTION = '3f2b8c1e-9a4d-4e7f-8b21-5c6d7e8f9a0b'
const LINE = `[2026-10-16T08:00:00.000Z|2026-10-16T08:00:00.100Z] ${CONNECTION} - CLICK_BEHAVIOR ROBOT_ONLINE CLICK_BEHAVIOR`

const toDocument = (line: string, connectionId = CONNECTION): ClientLogLineData => ({
  connectionId,
  sourceId: 'source',
  index: 0,
  ...parseLogLine(line, connectionId),
  isDevMode: false,
  sourceStartedAt: new Date(0),
  receivedAt: new Date(0)
})

describe('parseLogLine', () => {
  test('parses a LogController line into its interval and statuses, without keeping raw', () => {
    expect(parseLogLine(LINE, CONNECTION)).toEqual({
      start: new Date('2026-10-16T08:00:00.000Z'),
      end: new Date('2026-10-16T08:00:00.100Z'),
      statuses: ['CLICK_BEHAVIOR', 'ROBOT_ONLINE', 'CLICK_BEHAVIOR']
    })
  })

  test('keeps raw when the line belongs to another connection', () => {
    expect(parseLogLine(LINE, 'other-connection').raw).toBe(LINE)
  })

  test('keeps raw for a line that does not match the format', () => {
    expect(parseLogLine('garbage', CONNECTION)).toEqual({ start: null, end: null, statuses: [], raw: 'garbage' })
  })

  test('keeps raw when a timestamp is not a date', () => {
    const line = `[not-a-date|2026-10-16T08:00:00.100Z] ${CONNECTION} - KEY_UP`
    expect(parseLogLine(line, CONNECTION)).toMatchObject({ start: null, end: null, raw: line })
  })

  test('keeps raw when the timestamps are valid but not in canonical ISO form', () => {
    const line = `[2026-10-16T08:00:00Z|2026-10-16T08:00:00.100Z] ${CONNECTION} - KEY_UP`
    expect(parseLogLine(line, CONNECTION).raw).toBe(line)
  })
})

describe('formatLogLine', () => {
  test.each([
    ['a canonical line', LINE, CONNECTION],
    ['a foreign-connection line', LINE, 'other-connection'],
    ['an unparseable line', 'garbage', CONNECTION],
    ['a line with double spaces', LINE.replace(' - ', ' -  '), CONNECTION]
  ])('rebuilds %s exactly', (_, line, connectionId) => {
    expect(formatLogLine(toDocument(line, connectionId))).toBe(line)
  })
})
