import { BEGUN, matchingTitles, type Search, type SearchMessage } from '../ui/src/calendar/matching'

export class AnsweringWorker {
  onmessage: ((message: { data: SearchMessage }) => void) | null = null
  postMessage(search: Search) {
    queueMicrotask(() => {
      this.onmessage?.({ data: BEGUN })
      this.onmessage?.({ data: matchingTitles(search) })
    })
  }
  terminate() {}
}
