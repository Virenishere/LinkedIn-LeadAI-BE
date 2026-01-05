/**
 * Test file to verify Sales Navigator detection works with actual Unipile JSON
 * This matches the exact structure you provided
 */

import { detectAccountTypeFromFeatures } from '../../config/linkedin-limits.js';

// Test with your exact JSON structure
const testAccountData = {
  "object": "Account",
  "connection_params": {
    "im": {
      "id": "ACoAACcLjr0BfxswHLPOieykd9xqC746rGPUTQQ",
      "publicIdentifier": "skdutta03",
      "username": "Shubham K. Dutta",
      "premiumId": "ACwAACcLjr0B8SIixj3t4AUDwFzYBahCbu1dxlg",
      "premiumFeatures": [
        "sales_navigator"
      ],
      "premiumContractId": "2022019357",
    }
  },
  "name": "Shubham K. Dutta",
  "type": "LINKEDIN",
};

// Test the detection
const premiumFeatures = testAccountData.connection_params.im.premiumFeatures;
console.log('Testing with premiumFeatures:', premiumFeatures);

const detectedType = detectAccountTypeFromFeatures(premiumFeatures);
console.log('Detected type:', detectedType);

if (detectedType === 'SALES_NAVIGATOR') {
  console.log('✅ SUCCESS: Sales Navigator correctly detected!');
} else {
  console.log('❌ FAILED: Expected SALES_NAVIGATOR but got:', detectedType);
}

export { testAccountData };
