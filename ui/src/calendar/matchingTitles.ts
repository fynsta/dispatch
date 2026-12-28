import { BEGUN, matchingTitles, type Search, type SearchMessage } from './matching'

const say = (message: SearchMessage) => self.postMessage(message)

self.onmessage = ({ data }: MessageEvent<Search>) => {
  say(BEGUN)
  say(matchingTitles(data))
}
