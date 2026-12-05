import { channel } from 'node:diagnostics_channel'
import { EventEmitter } from 'node:events'

export function connectTo(remoteAddress: string, remoteFamily = 'IPv4') {
  const socket = Object.assign(new EventEmitter(), { remoteAddress, remoteFamily })
  channel('net.client.socket').publish({ socket })
  socket.emit('connect')
}
