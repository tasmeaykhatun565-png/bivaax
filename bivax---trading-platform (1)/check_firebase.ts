import { initializeApp } from 'firebase/app';
import { getFirestore, collection, getDocs, doc, getDoc } from 'firebase/firestore';
import firebaseConfig from './firebase-applet-config.json' assert { type: 'json' };

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

async function checkAdmins() {
  try {
    const adminEmail = "hamproosapport@gmail.com";
    console.log("Checking admin email:", adminEmail);
    
    // Check app_config/settings
    const settingsSnap = await getDoc(doc(db, 'app_config', 'settings'));
    console.log("app_config/settings exists:", settingsSnap.exists());
    if (settingsSnap.exists()) console.log("Settings data:", settingsSnap.data());

    // Check admins collection
    const adminsSnap = await getDocs(collection(db, 'admins'));
    console.log("Admins count:", adminsSnap.size);
    adminsSnap.forEach(doc => {
      console.log("Admin doc ID:", doc.id, "Data:", doc.data());
    });

  } catch (e) {
    console.error("Error:", e);
  }
}

checkAdmins();
