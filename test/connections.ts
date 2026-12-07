import { channel } from 'node:diagnostics_channel'
import { EventEmitter } from 'node:events'

function opened(remoteAddress?: string, remoteFamily = 'IPv4') {
  const socket = Object.assign(new EventEmitter(), { remoteAddress, remoteFamily })
  channel('net.client.socket').publish({ socket })
  return socket
}

export function connectTo(remoteAddress: string, remoteFamily = 'IPv4') {
  const socket = opened(remoteAddress, remoteFamily)
  socket.emit('connect')
  socket.emit('secureConnect')
}

export function resetOnHandshake(remoteAddress: string) {
  const socket = opened(remoteAddress)
  socket.emit('connect')
  socket.emit('close', true)
}

export function failToConnect() {
  opened().emit('close', true)
}
