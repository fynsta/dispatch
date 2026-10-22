// Stands in for nodemailer in the providers' demo: their SMTP hosts is not reached, a sent message is only written to the
// backend's log. send.js uses createTransport(…).sendMail and verify, nothing else of it.
export default {
  createTransport: () => ({
    sendMail: async ({ envelope }) => {
      console.log(`demo-sent: ${envelope.from} → ${envelope.to.join(', ')}`)
      return { accepted: envelope.to, rejected: [], response: '250 OK' }
    },
    verify: async () => true,
  }),
}
