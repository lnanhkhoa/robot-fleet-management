'use client'

import { memo, useState, useSyncExternalStore, type ReactElement } from 'react'
import VendorLogController from './LogController'

/**
 * The vendor LogController re-runs its effect on every render (an inline function is in its
 * dependencies) and each run starts a setInterval that is never cleared. With stable props
 * (`exportLog` from logShipper and a label from `useEventCount`) this memoized wrapper renders it
 * once per mount, so it keeps exactly one interval instead of one per counter update.
 */
export const LogController = memo(VendorLogController)

class EventCount {
  #count = 0
  #listeners = new Set<() => void>()

  increment = () => {
    this.#count++
    this.#listeners.forEach((listener) => listener())
  }

  get = () => this.#count

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }
}

function CountLabel({ count }: { count: EventCount }) {
  return useSyncExternalStore(count.subscribe, count.get, count.get)
}

/**
 * Counts one event for a LogController. `label` renders the current count and never changes
 * identity, so passing it as LogController's children does not re-render LogController.
 */
export function useEventCount(): [label: ReactElement, increment: () => void] {
  const [count] = useState(() => new EventCount())
  const [label] = useState(() => <CountLabel count={count} />)
  return [label, count.increment]
}
