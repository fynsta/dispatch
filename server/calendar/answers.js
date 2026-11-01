import { readData, writeData } from '../files.js'

// How the user answered invitations in Dispatch: { [`${account id} ${event UID}`]: { answer, calendar } }, `answer`
// 'accepted', 'tentative' or 'declined', and `calendar` what the account's calendar said then; once that has changed,
// the answer was given again somewhere else. Older ones are only the answer.
export const answers = () => readData('answers.json', {})
export const saveAnswer = (key, answer) => writeData('answers.json', { ...answers(), [key]: answer })
