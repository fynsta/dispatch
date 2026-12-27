import { matchingTitles, type Search } from './statistics'

self.onmessage = ({ data }: MessageEvent<Search>) => self.postMessage(matchingTitles(data))
