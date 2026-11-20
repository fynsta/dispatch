/** Opens a web page in the browser, without handing it a way back to Dispatch's window. */
export const browse = (url: string) => void window.open(url, '_blank', 'noopener,noreferrer')
