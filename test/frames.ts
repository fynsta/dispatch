export const framed = (frame: Element | null | undefined) => (frame as HTMLIFrameElement | null | undefined)?.contentDocument?.documentElement.outerHTML ?? ''
