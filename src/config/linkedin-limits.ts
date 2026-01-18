/**
 * LinkedIn Account Limits Configuration
 * Defines daily limits for different LinkedIn account types based on Sales Navigator features
 */

export const LINKEDIN_LIMITS = {
  SALES_NAVIGATOR: {
    dailyConnectionRequests: 20,
    weeklyConnectionRequests: 100, // LinkedIn weekly limit for Sales Navigator
    dailyInMails: 10,
    dailyMessages: 50,
    description: "Sales Navigator Premium"
  },
  PREMIUM: {
    dailyConnectionRequests: 20,
    weeklyConnectionRequests: 80, // LinkedIn weekly limit for Premium
    dailyInMails: 5,
    dailyMessages: 30,
    description: "LinkedIn Premium"
  },
  BASIC: {
    dailyConnectionRequests: 15,
    weeklyConnectionRequests: 60, // LinkedIn weekly limit for Basic
    dailyInMails: 0,
    dailyMessages: 20,
    description: "Basic LinkedIn"
  },
} as const;

export type AccountType = keyof typeof LINKEDIN_LIMITS;

/**
 * Get limits for a specific account type
 */
export function getLimitsForAccount(
  accountType: string
): (typeof LINKEDIN_LIMITS)[AccountType] {
  const normalizedType = accountType.toUpperCase() as AccountType;
  
  if (normalizedType in LINKEDIN_LIMITS) {
    return LINKEDIN_LIMITS[normalizedType];
  }
  
  // Default to BASIC if unknown type
  return LINKEDIN_LIMITS.BASIC;
}

/**
 * Check if account type supports InMail
 */
export function supportsInMail(accountType: string): boolean {
  const limits = getLimitsForAccount(accountType);
  return limits.dailyInMails > 0;
}

/**
 * Check if account has Sales Navigator
 */
export function isSalesNavigator(accountType: string): boolean {
  return accountType.toUpperCase() === 'SALES_NAVIGATOR';
}

/**
 * Detect account type from Unipile Premium Features
 * @param premiumFeatures - Array of premium features from Unipile (e.g., ["sales_navigator", ...])
 */
export function detectAccountTypeFromFeatures(premiumFeatures?: string[]): AccountType {
  if (!premiumFeatures || premiumFeatures.length === 0) {
    return 'BASIC';
  }

  // Normalize all features to lowercase for comparison
  const normalizedFeatures = premiumFeatures.map(f => f.toLowerCase());

  // Check for Sales Navigator in premium features (including trial variations)
  const hasSalesNav = normalizedFeatures.some(feature => {
    return (
      feature.includes('sales_navigator') ||
      feature.includes('sales navigator') ||
      feature.includes('salesnav') ||
      feature.includes('sales_nav') ||
      feature === 'navigator' ||
      // Trial variations
      feature.includes('sales_navigator_trial') ||
      feature.includes('sales navigator trial') ||
      feature.includes('navigator_trial') ||
      feature.includes('navigator trial')
    );
  });

  if (hasSalesNav) {
    return 'SALES_NAVIGATOR';
  }

  // Check for Premium indicators
  const hasPremium = normalizedFeatures.some(feature =>
    feature.includes('premium')
  );

  if (hasPremium) {
    return 'PREMIUM';
  }

  return 'BASIC';
}
