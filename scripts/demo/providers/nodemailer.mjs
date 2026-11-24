export default {
  createTransport: () => ({
    sendMail: async ({ envelope }) => {
      console.log(`demo-sent: ${envelope.from} → ${envelope.to.join(', ')}`)
      return { accepted: envelope.to, rejected: [], response: '250 OK' }
    },
    verify: async () => true,
  }),
}
