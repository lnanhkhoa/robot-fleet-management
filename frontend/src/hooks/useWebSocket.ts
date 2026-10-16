'use client'

import { useEffect, useRef, useState } from 'react'

const RECONNECT_DELAY_MS = 3000

/**
 * Keeps a WebSocket open to `url`, reconnecting after drops, and calls `onMessage`
 * for every frame (no frame is coalesced away between renders).
 */
export function useWebSocket(url: string, onMessage: (data: string) => void): { isConnected: boolean } {
  const [isConnected, setIsConnected] = useState(false)
  const onMessageRef = useRef(onMessage)

  useEffect(() => {
    onMessageRef.current = onMessage
  })

  useEffect(() => {
    let socket: WebSocket | null = null
    let reconnectTimer: number | undefined
    let disposed = false

    const connect = () => {
      socket = new WebSocket(url)
      socket.onopen = () => setIsConnected(true)
      socket.onmessage = (event) => onMessageRef.current(event.data)
      socket.onclose = () => {
        setIsConnected(false)
        if (!disposed) reconnectTimer = window.setTimeout(connect, RECONNECT_DELAY_MS)
      }
    }

    connect()

    return () => {
      disposed = true
      window.clearTimeout(reconnectTimer)
      const current = socket
      if (!current) return
      // A disposed socket must not report state or messages for its replacement.
      current.onmessage = null
      current.onclose = null
      if (current.readyState === WebSocket.CONNECTING) {
        // Closing while CONNECTING makes the browser log "closed before the connection is
        // established" (hit on every dev mount by React StrictMode); close once open instead.
        current.onopen = () => current.close()
      } else {
        current.onopen = null
        current.close()
      }
    }
  }, [url])

  return { isConnected }
}
