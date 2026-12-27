import { matchingTitles, type Search } from '../ui/src/calendar/statistics'

export class AnsweringWorker {
  onmessage: ((message: { data: number[] }) => void) | null = null
  postMessage(search: Search) {
    queueMicrotask(() => this.onmessage?.({ data: matchingTitles(search) }))
  }
  terminate() {
    this.onmessage = null
  }
}
