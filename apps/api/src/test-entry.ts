import { createApp } from "./index.js";

const app = createApp({
  sendVerificationEmail: async (delivery, { database }) => {
    await database
      .prepare(
        `INSERT INTO email_test_deliveries (email, verification_url)
         VALUES (?, ?)`,
      )
      .bind(delivery.to, delivery.verificationUrl)
      .run();
  },
});

export default app;
