'use client'

import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { useWebSocket } from '../hooks/useWebSocket'
import type { WebSocketMessage } from '../types/robot'
import { fleetReducer, type FleetState } from '../utils/fleetState'

const DASHBOARD_WS_URL = `${process.env.WEBSOCKET_URL}/dashboard`
const EMPTY_FLEET: FleetState = new Map()

type MessageListener = (message: WebSocketMessage) => void

interface FleetContextValue {
  fleet: FleetState
  hasSnapshot: boolean
  isConnected: boolean
  /** Calls `listener` with every dashboard message, after fleet state handles it; returns the unsubscribe function. */
  onMessage: (listener: MessageListener) => () => void
}

const FleetContext = createContext<FleetContextValue | null>(null)

export function useFleet(): FleetContextValue {
  const value = use(FleetContext)
  if (!value) throw new Error('useFleet must be used inside <FleetProvider>')
  return value
}

/** Calls the latest `listener` with every dashboard message for as long as the component is mounted. */
export function useFleetMessages(listener: MessageListener): void {
  const { onMessage } = useFleet()
  const listenerRef = useRef(listener)

  useEffect(() => {
    listenerRef.current = listener
  })

  useEffect(() => onMessage((message) => listenerRef.current(message)), [onMessage])
}

/** Owns the dashboard WebSocket for every page: live fleet state plus a message feed. */
export default function FleetProvider({ children }: { children: ReactNode }) {
  const [fleet, dispatch] = useReducer(fleetReducer, EMPTY_FLEET)
  const [hasSnapshot, setHasSnapshot] = useState(false)
  const [listeners] = useState(() => new Set<MessageListener>())

  const onMessage = useCallback(
    (listener: MessageListener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    [listeners]
  )

  const handleMessage = (raw: string) => {
    let message: WebSocketMessage
    try {
      message = JSON.parse(raw)
    } catch (error) {
      console.error('Invalid dashboard message:', error)
      return
    }

    if (message.type === 'initial_robots') {
      setHasSnapshot(true)
    } else if (message.type === 'error') {
      console.error('Server error:', message.errors)
    }
    dispatch(message)
    listeners.forEach((listener) => listener(message))
  }

  const { isConnected } = useWebSocket(DASHBOARD_WS_URL, handleMessage)

  const value = useMemo(
    () => ({ fleet, hasSnapshot, isConnected, onMessage }),
    [fleet, hasSnapshot, isConnected, onMessage]
  )
  return <FleetContext value={value}>{children}</FleetContext>
}
