const fs = require('fs');
const { execSync } = require('child_process');
const path = require('path');

try {
  const saVar = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!saVar) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT env var is not defined!");
  }
  
  const keyPath = path.join(process.cwd(), 'service_account_temp.json');
  fs.writeFileSync(keyPath, saVar);
  console.log("Wrote service account key to temp file:", keyPath);

  console.log("Running firebase rules deploy using service account key...");
  execSync(
    `GOOGLE_APPLICATION_CREDENTIALS="${keyPath}" npx firebase deploy --only firestore:rules --project hamproo-b68f8`,
    { stdio: 'inherit' }
  );
  console.log("SUCCESS: Rules deployed successfully to hamproo-b68f8!");

  // Clean up
  try {
    fs.unlinkSync(keyPath);
  } catch(e) {}
} catch (err) {
  console.error("Rules deployment failed:", err.message);
  process.exit(1);
}
