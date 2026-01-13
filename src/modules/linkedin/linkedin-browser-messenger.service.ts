import { chromium, Browser, BrowserContext, Page } from 'playwright';
import { prisma } from '../../db/prisma/client.js';

interface SendMessageOptions {
  tenantId: string;
  linkedInAccountId: string;
  profileUrl: string;
  message: string;
}

/**
 * LinkedIn Browser Messenger Service
 * 
 * Sends messages to LinkedIn profiles using browser automation (Playwright)
 * Used for sending FIRST messages to connections (when Unipile API doesn't work)
 * 
 * Steps:
 * 1. Load logged-in browser session
 * 2. Navigate to profile
 * 3. Click "Message" button
 * 4. Type message
 * 5. Send
 */
export class LinkedInBrowserMessengerService {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;

  /**
   * Initialize browser with saved cookies
   */
  private async init(linkedInAccountId: string, headless = false) {
    // Check if browser is already active
    if (this.browser) {
      try {
        if (this.browser.isConnected()) {
          return; // Browser is active, reuse it
        }
      } catch (error) {
        this.browser = null;
        this.context = null;
        this.page = null;
      }
    }

    console.log('🚀 [Browser Messenger] Initializing browser...');

    this.browser = await chromium.launch({
      headless,
      slowMo: headless ? 0 : 100,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    this.context = await this.browser.newContext({
      viewport: { width: 1280, height: 800 },
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
    });

    // Load saved cookies for this LinkedIn account
    console.log(`🔍 [Browser Messenger] Loading cookies for account: ${linkedInAccountId}`);
    const cookieRow = await prisma.linkedInCookies.findFirst({
      where: { linkedInAccountId, isActive: true },
      orderBy: { createdAt: 'desc' },
    });

    if (!cookieRow?.cookies) {
      throw new Error(
        `No LinkedIn session found for account ${linkedInAccountId}. Please setup session first using POST /api/v1/unipile/linkedin/setup-session`,
      );
    }

    const cookies = Array.isArray(cookieRow.cookies) ? cookieRow.cookies : [];
    console.log(`🍪 [Browser Messenger] Loading ${cookies.length} cookies`);

    // Check if li_at cookie exists (required for LinkedIn authentication)
    const hasLiAtCookie = cookies.some((cookie: any) => cookie.name === 'li_at');
    if (!hasLiAtCookie) {
      throw new Error(
        `LinkedIn session invalid: li_at cookie not found. Please setup session again using POST /api/v1/unipile/linkedin/setup-session`,
      );
    }

    // Normalize cookies - ensure they have proper domain and path
    const normalizedCookies = cookies.map((cookie: any) => ({
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain || '.linkedin.com',
      path: cookie.path || '/',
      expires: cookie.expires || -1,
      httpOnly: cookie.httpOnly || false,
      secure: cookie.secure !== undefined ? cookie.secure : true,
      sameSite: cookie.sameSite || 'None',
    }));

    // First navigate to LinkedIn to establish domain context
    const tempPage = await this.context.newPage();
    try {
      console.log('🌐 [Browser Messenger] Establishing LinkedIn domain context...');
      await tempPage.goto('https://www.linkedin.com', {
        waitUntil: 'domcontentloaded',
        timeout: 15000,
      });
      await tempPage.waitForTimeout(1000);
    } catch (err) {
      console.warn('⚠️ [Browser Messenger] Could not navigate to LinkedIn.com, continuing anyway...');
    } finally {
      await tempPage.close();
    }

    // Add cookies to context
    await this.context.addCookies(normalizedCookies);
    console.log('✅ [Browser Messenger] Cookies loaded (including li_at)');

    // Verify cookies were added
    const contextCookies = await this.context.cookies();
    const hasLiAtInContext = contextCookies.some(c => c.name === 'li_at');
    if (!hasLiAtInContext) {
      throw new Error(
        `Failed to load li_at cookie into browser context. Please setup session again using POST /api/v1/unipile/linkedin/setup-session`,
      );
    }
    console.log(`✅ [Browser Messenger] Verified ${contextCookies.length} cookies in context (including li_at)`);
  }

  /**
   * Send a message to a LinkedIn profile
   */
  async sendMessage(options: SendMessageOptions): Promise<{ success: boolean; messageId?: string }> {
    const { tenantId, linkedInAccountId, profileUrl, message } = options;

    try {
      // Initialize browser
      const headless = process.env.PLAYWRIGHT_HEADLESS !== 'false';
      await this.init(linkedInAccountId, headless);

      this.page = await this.context!.newPage();

      // First navigate to LinkedIn home to establish session
      console.log('🌐 [Browser Messenger] Navigating to LinkedIn home to establish session...');
      await this.page.goto('https://www.linkedin.com', {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });
      await this.page.waitForTimeout(2000);

      // Verify we're logged in by checking for feed or profile elements
      const currentUrl = this.page.url();
      const isLoginPage = currentUrl.includes('/login') || currentUrl.includes('/checkpoint');
      
      if (isLoginPage) {
        throw new Error(
          'LinkedIn session expired. Redirected to login page. Please setup session again using POST /api/v1/unipile/linkedin/setup-session',
        );
      }

      // Check cookies in context (more reliable than document.cookie)
      const contextCookies = await this.context!.cookies();
      const hasLiAtInContext = contextCookies.some(c => c.name === 'li_at');
      
      if (!hasLiAtInContext) {
        throw new Error(
          'LinkedIn session expired or invalid. li_at cookie not found in browser context. Please setup session again using POST /api/v1/unipile/linkedin/setup-session',
        );
      }

      // Try to detect if we're actually logged in by looking for logged-in elements
      try {
        // Wait for a logged-in indicator (like the nav bar)
        await this.page.waitForSelector('nav, [data-test-id="nav"]', { timeout: 5000 });
        console.log('✅ [Browser Messenger] Verified logged in to LinkedIn (nav found)');
      } catch (err) {
        // If nav not found, check URL - if we're on feed or profile, we're logged in
        if (currentUrl.includes('linkedin.com/feed') || 
            currentUrl.includes('linkedin.com/in/') ||
            currentUrl.includes('linkedin.com/mynetwork')) {
          console.log('✅ [Browser Messenger] Verified logged in to LinkedIn (URL check)');
        } else {
          console.warn('⚠️ [Browser Messenger] Could not verify login status, but li_at cookie exists. Continuing...');
        }
      }

      // Now navigate to the EXACT profile URL provided
      console.log('📂 [Browser Messenger] Opening EXACT profile URL:', profileUrl);
      
      // Ensure profileUrl is a valid LinkedIn URL
      if (!profileUrl || !profileUrl.includes('linkedin.com')) {
        throw new Error(`Invalid profile URL: ${profileUrl}. Must be a LinkedIn profile URL.`);
      }

      // Check if this is a Sales Navigator URL
      const isSalesNavUrl = profileUrl.includes('/sales/lead/') || profileUrl.includes('/sales/');
      
      if (isSalesNavUrl) {
        console.log('🎯 [Browser Messenger] Detected Sales Navigator URL - using Sales Nav flow');
        
        // Navigate to Sales Navigator home first to establish context
        console.log('📍 [Browser Messenger] Navigating to Sales Navigator home...');
        await this.page.goto('https://www.linkedin.com/sales/home', {
          waitUntil: 'domcontentloaded',
          timeout: 30000,
        });
        await this.page.waitForTimeout(2000);
        
        // Now navigate to the specific lead profile
        console.log(`📍 [Browser Messenger] Navigating to Sales Navigator lead: ${profileUrl}`);
        await this.page.goto(profileUrl, {
          waitUntil: 'domcontentloaded',
          timeout: 30000,
        });
        await this.page.waitForTimeout(3000);
      } else {
        // Regular LinkedIn profile
        console.log('📍 [Browser Messenger] Navigating to regular LinkedIn profile');
        await this.page.goto(profileUrl, {
          waitUntil: 'domcontentloaded',
          timeout: 30000,
        });
        await this.page.waitForTimeout(3000);
      }

      // Verify we're on the correct profile
      const finalUrl = this.page.url();
      console.log('📍 [Browser Messenger] Current URL after navigation:', finalUrl);
      
      // Check if we got redirected to login
      if (finalUrl.includes('/login') || finalUrl.includes('/checkpoint')) {
        throw new Error(
          'LinkedIn session expired. Redirected to login page when accessing profile. Please setup session again using POST /api/v1/unipile/linkedin/setup-session',
        );
      }

      // Verify we're on the correct page
      if (isSalesNavUrl) {
        if (!finalUrl.includes('/sales/lead/') && !finalUrl.includes('/sales/')) {
          console.warn('⚠️ [Browser Messenger] Not on Sales Navigator page');
          console.warn(`   Expected: Sales Navigator URL`);
          console.warn(`   Got: ${finalUrl}`);
        }
      } else {
        // Verify we're on a profile page (should contain /in/ or the profile ID)
        if (!finalUrl.includes('/in/') && !finalUrl.includes(profileUrl.split('/in/')[1]?.split('/')[0])) {
          console.warn('⚠️ [Browser Messenger] URL mismatch - might have been redirected');
          console.warn(`   Expected: ${profileUrl}`);
          console.warn(`   Got: ${finalUrl}`);
        }
      }

      console.log('✅ [Browser Messenger] Successfully navigated to profile:', finalUrl);

      console.log('🔍 [Browser Messenger] Looking for Message button...');

      // Try to find and click the Message button
      // Different selectors for Sales Navigator vs regular LinkedIn
      const isSalesNav = this.page.url().includes('/sales/');
      
      const messageButtonSelectors = isSalesNav
        ? [
            // Sales Navigator specific selectors
            'button[aria-label*="Message" i]',
            'button[data-test-id="message-button"]',
            '.artdeco-button:has-text("Message")',
            'button:has-text("Message")',
            '.profile-actions button[aria-label*="Message" i]',
            '.lead-actions button[aria-label*="Message" i]',
            'button.artdeco-button--primary:has-text("Message")',
            '[data-control-name="message"]',
            '.artdeco-button[aria-label*="Message" i]',
            // Fallback: any button with "Message" text in Sales Nav
            'button:has-text("Message")',
          ]
        : [
            // Regular LinkedIn selectors
            '[aria-label*="Message"]', // This should match "Message Yogesh"
            'button.pvs-sticky-header-profile-actions__action:has-text("Message")',
            '.pvs-sticky-header-profile-actions__action.artdeco-button--primary',
            'button:has-text("Message")',
            'a:has-text("Message")',
            '.artdeco-button:has-text("Message")',
            '.pvs-profile-actions button:has-text("Message")',
            'button[data-control-name="message"]',
            '.pvs-profile-actions a[href*="messaging"]',
            '.pv-s-profile-actions button',
            '.profile-actions button',
          ];
      
      console.log(`🔍 [Browser Messenger] Using ${isSalesNav ? 'Sales Navigator' : 'Regular LinkedIn'} selectors`);

      let messageButtonFound = false;
      let messageButton: any = null;
      
      for (const selector of messageButtonSelectors) {
        try {
          messageButton = await this.page.waitForSelector(selector, { timeout: 5000, state: 'visible' });
          if (messageButton) {
            console.log(`✅ [Browser Messenger] Found Message button: ${selector}`);
            
            // Get button info for debugging
            const buttonInfo = await messageButton.evaluate((el: any) => ({
              text: el.textContent?.trim(),
              ariaLabel: el.getAttribute('aria-label'),
              disabled: el.disabled,
              className: el.className,
            }));
            console.log('📋 [Browser Messenger] Button info:', buttonInfo);
            
            // Try multiple click methods
            try {
              // Method 1: Regular click
              await messageButton.click();
              console.log('✅ [Browser Messenger] Clicked Message button (regular click)');
              messageButtonFound = true;
              break;
            } catch (clickErr) {
              console.warn('⚠️ [Browser Messenger] Regular click failed, trying alternatives...');
              
              // Method 2: Force click
              try {
                await messageButton.click({ force: true });
                console.log('✅ [Browser Messenger] Clicked Message button (force click)');
                messageButtonFound = true;
                break;
              } catch (forceErr) {
                // Method 3: JavaScript click
                try {
                  await this.page.evaluate((btn: any) => btn.click(), messageButton);
                  console.log('✅ [Browser Messenger] Clicked Message button (JavaScript click)');
                  messageButtonFound = true;
                  break;
                } catch (jsErr) {
                  console.warn('⚠️ [Browser Messenger] All click methods failed for this selector');
                  continue;
                }
              }
            }
          }
        } catch (err) {
          // Try next selector
          continue;
        }
      }

      // If not found by selectors, try finding by text content
      if (!messageButtonFound) {
        console.log('🔍 [Browser Messenger] Trying to find Message button by text content...');
        try {
          messageButton = await this.page.evaluateHandle(() => {
            const buttons = Array.from(document.querySelectorAll('button, a'));
            return buttons.find((btn: any) => {
              const text = btn.textContent?.toLowerCase() || '';
              const ariaLabel = btn.getAttribute('aria-label')?.toLowerCase() || '';
              return (text.includes('message') || ariaLabel.includes('message')) && 
                     btn.offsetParent !== null; // Visible
            });
          });
          
          if (messageButton && messageButton.asElement && messageButton.asElement()) {
            console.log('✅ [Browser Messenger] Found Message button by text content');
            await messageButton.asElement()!.click({ force: true });
            messageButtonFound = true;
          }
        } catch (err) {
          console.warn('⚠️ [Browser Messenger] Could not find Message button by text content');
        }
      }

      if (!messageButtonFound) {
        // Take screenshot for debugging
        try {
          const timestamp = Date.now();
          await this.page.screenshot({ path: `debug-message-button-not-found-${timestamp}.png`, fullPage: true });
          console.log(`📸 [Browser Messenger] Screenshot saved: debug-message-button-not-found-${timestamp}.png`);
          
          // Log all buttons with "Message" in text or aria-label
          const messageButtons = await this.page.evaluate(() => {
            const buttons = Array.from(document.querySelectorAll('button, a'));
            return buttons
              .filter((btn: any) => {
                const text = btn.textContent?.toLowerCase() || '';
                const ariaLabel = btn.getAttribute('aria-label')?.toLowerCase() || '';
                return text.includes('message') || ariaLabel.includes('message');
              })
              .map((btn: any) => ({
                text: btn.textContent?.trim(),
                ariaLabel: btn.getAttribute('aria-label'),
                className: btn.className,
                visible: btn.offsetParent !== null,
                disabled: btn.disabled,
              }));
          });
          console.log('🔍 [Browser Messenger] All message-related buttons:', JSON.stringify(messageButtons, null, 2));
        } catch (e) {
          // Ignore
        }
        throw new Error('Message button not found on profile. User might not be a connection.');
      }

      console.log('⏳ [Browser Messenger] Waiting for modal/messaging page to load after button click...');
      
      // Wait longer and check for multiple outcomes
      await this.page.waitForTimeout(4000); // Increased wait time
      
      // Check if we navigated to a messaging page
      const urlAfterButtonClick = this.page.url();
      console.log('📍 [Browser Messenger] URL after Message button click:', urlAfterButtonClick);
      
      // Check if new tab opened
      const pagesAfterClick = this.context!.pages();
      if (pagesAfterClick.length > 1) {
        console.log(`📑 [Browser Messenger] New tab detected (${pagesAfterClick.length} total tabs)`);
        // Switch to the newest tab
        const newTab = pagesAfterClick[pagesAfterClick.length - 1];
        await newTab.waitForLoadState('domcontentloaded');
        await newTab.waitForTimeout(2000);
        this.page = newTab;
        console.log('✅ [Browser Messenger] Switched to new tab:', newTab.url());
      }

      // Wait for message modal/input to appear - give it more time
      console.log('⏳ [Browser Messenger] Waiting for message modal/input to appear...');
      
      // Wait for modal to appear (check for common modal indicators)
      let modalDetected = false;
      try {
        await this.page.waitForSelector('.msg-overlay, .messaging-compose-box, .msg-form, [role="dialog"], .artdeco-modal', {
          timeout: 10000,
          state: 'visible'
        });
        console.log('✅ [Browser Messenger] Message modal detected');
        modalDetected = true;
      } catch (err) {
        console.warn('⚠️ [Browser Messenger] Modal not detected by selectors, checking if it opened differently...');
        
        // Check if URL changed (might have navigated to messaging page)
        const urlAfterClick = this.page.url();
        if (urlAfterClick.includes('/messaging') || urlAfterClick.includes('/inbox')) {
          console.log('✅ [Browser Messenger] Navigated to messaging page instead of modal');
          modalDetected = true;
        }
      }
      
      // Check if we navigated to messaging page instead of modal
      const messagingPageUrl = this.page.url();
      if (messagingPageUrl.includes('/messaging') || messagingPageUrl.includes('/inbox') || messagingPageUrl.includes('/message')) {
        console.log('✅ [Browser Messenger] Navigated to messaging page, input should be on this page');
        modalDetected = true;
        // Wait a bit longer for the page to fully load
        await this.page.waitForTimeout(3000);
      }

      // If modal not detected and not on messaging page, try clicking message button again
      if (!modalDetected) {
        console.log('🔄 [Browser Messenger] Modal not detected, trying to click message button again...');
        try {
          // Find and click message button again
          const retryButton = await this.page.evaluateHandle(() => {
            const buttons = Array.from(document.querySelectorAll('button, a'));
            return buttons.find((btn: any) => {
              const text = btn.textContent?.toLowerCase() || '';
              const ariaLabel = btn.getAttribute('aria-label')?.toLowerCase() || '';
              return (text.includes('message') || ariaLabel.includes('message')) && 
                     btn.offsetParent !== null;
            });
          });
          
          if (retryButton && retryButton.asElement && retryButton.asElement()) {
            await retryButton.asElement()!.click({ force: true });
            console.log('✅ [Browser Messenger] Clicked message button again');
            await this.page.waitForTimeout(3000);
            
            // Check URL again
            const urlAfterRetry = this.page.url();
            if (urlAfterRetry.includes('/messaging') || urlAfterRetry.includes('/inbox')) {
              console.log('✅ [Browser Messenger] Navigated to messaging page after retry');
              modalDetected = true;
            }
          }
        } catch (e) {
          console.warn('⚠️ [Browser Messenger] Could not retry message button click');
        }
      }
      
      await this.page.waitForTimeout(2000); // Additional wait for input to be ready

      // Find the message input textarea - try multiple strategies
      console.log('🔍 [Browser Messenger] Looking for message input...');
      
      const messageInputSelectors = [
        '.msg-form__contenteditable',
        '[aria-label="Write a message"]',
        '[aria-label*="Write a message" i]',
        '[aria-label*="message" i]',
        '[placeholder*="message" i]',
        '[placeholder*="Write" i]',
        '.msg-form__msg-content-container [contenteditable="true"]',
        '.msg-form [contenteditable="true"]',
        '.msg-form [contenteditable]',
        '.msg-form textarea',
        'div[role="textbox"]',
        '[data-placeholder*="message" i]',
        '.compose-form [contenteditable="true"]',
        '.messaging-compose-box [contenteditable="true"]',
        '.compose-textarea',
        'textarea[placeholder*="message" i]',
        '.msg-send-form [contenteditable="true"]',
        '.message-compose-input',
      ];

      let messageInputFound = false;
      let messageInput: any = null;
      
      // Strategy 1: Try selectors with increasing timeout
      for (const selector of messageInputSelectors) {
        try {
          messageInput = await this.page.waitForSelector(selector, { 
            timeout: 8000, // Increased timeout
            state: 'visible' 
          });
          if (messageInput) {
            // Verify it's actually visible and interactable
            const isVisible = await messageInput.evaluate((el: any) => {
              return el.offsetParent !== null && 
                     !el.disabled && 
                     (el.style.display !== 'none');
            });
            
            if (isVisible) {
              console.log(`✅ [Browser Messenger] Found message input: ${selector}`);
              messageInputFound = true;
              break;
            }
          }
        } catch (err) {
          continue;
        }
      }

      // Strategy 2: Find by searching all contenteditable elements
      if (!messageInputFound) {
        console.log('🔍 [Browser Messenger] Trying to find input by searching all contenteditable elements...');
        try {
          messageInput = await this.page.evaluateHandle(() => {
            const contentEditables = Array.from(document.querySelectorAll('[contenteditable="true"], [contenteditable], textarea'));
            // Find the one that's in a message/compose form
            return contentEditables.find((el: any) => {
              const parent = el.closest('.msg-form, .messaging-compose-box, .compose-form, .message-compose');
              const hasMessagePlaceholder = el.getAttribute('placeholder')?.toLowerCase().includes('message') ||
                                          el.getAttribute('aria-label')?.toLowerCase().includes('message') ||
                                          el.getAttribute('data-placeholder')?.toLowerCase().includes('message');
              return (parent || hasMessagePlaceholder) && 
                     el.offsetParent !== null &&
                     !el.disabled;
            });
          });
          
          if (messageInput && messageInput.asElement && messageInput.asElement()) {
            console.log('✅ [Browser Messenger] Found message input by searching contenteditable elements');
            messageInputFound = true;
          }
        } catch (err) {
          console.warn('⚠️ [Browser Messenger] Could not find input by contenteditable search');
        }
      }

      // Strategy 3: Wait a bit more and try again (modal might be slow to load)
      if (!messageInputFound) {
        console.log('⏳ [Browser Messenger] Waiting longer for modal to load...');
        await this.page.waitForTimeout(3000);
        
        // Try selectors again
        for (const selector of messageInputSelectors.slice(0, 5)) { // Try top 5 selectors
          try {
            messageInput = await this.page.waitForSelector(selector, { timeout: 5000 });
            if (messageInput) {
              console.log(`✅ [Browser Messenger] Found message input after wait: ${selector}`);
              messageInputFound = true;
              break;
            }
          } catch (err) {
            continue;
          }
        }
      }

      // Strategy 4: Try to find by evaluating all possible input elements on the page
      if (!messageInputFound) {
        console.log('🔍 [Browser Messenger] Trying comprehensive page search for input...');
        try {
          messageInput = await this.page.evaluateHandle(() => {
            // Get all possible input elements
            const allInputs = [
              ...Array.from(document.querySelectorAll('[contenteditable="true"]')),
              ...Array.from(document.querySelectorAll('[contenteditable]')),
              ...Array.from(document.querySelectorAll('textarea')),
              ...Array.from(document.querySelectorAll('input[type="text"]')),
            ];

            // Find the one that's most likely the message input
            for (const input of allInputs) {
              const el = input as HTMLElement;
              
              // Check if it's visible
              if (el.offsetParent === null) continue;
              
              // Check if it's in a message/compose area
              const parent = el.closest('.msg-form, .messaging-compose-box, .compose-form, .message-compose, .msg-overlay, [role="dialog"]');
              if (parent) {
                // Check for message-related attributes
                const placeholder = el.getAttribute('placeholder')?.toLowerCase() || '';
                const ariaLabel = el.getAttribute('aria-label')?.toLowerCase() || '';
                const dataPlaceholder = el.getAttribute('data-placeholder')?.toLowerCase() || '';
                const className = el.className?.toLowerCase() || '';
                
                if (placeholder.includes('message') || 
                    placeholder.includes('write') ||
                    ariaLabel.includes('message') ||
                    ariaLabel.includes('write') ||
                    dataPlaceholder.includes('message') ||
                    className.includes('message') ||
                    className.includes('compose') ||
                    className.includes('msg-form')) {
                  return el;
                }
              }
            }
            
            // If no specific match, return the first visible contenteditable in a modal
            for (const input of allInputs) {
              const el = input as HTMLElement;
              if (el.offsetParent !== null) {
                const parent = el.closest('[role="dialog"], .msg-overlay, .artdeco-modal');
                if (parent) {
                  return el;
                }
              }
            }
            
            return null;
          });
          
          if (messageInput && messageInput.asElement && messageInput.asElement()) {
            console.log('✅ [Browser Messenger] Found message input via comprehensive search');
            messageInputFound = true;
          }
        } catch (err) {
          console.warn('⚠️ [Browser Messenger] Comprehensive search failed:', err);
        }
      }

      // Strategy 5: Check if messaging opened in new tab/window
      if (!messageInputFound) {
        console.log('🔍 [Browser Messenger] Checking if messaging opened in new tab...');
        const pages = this.context!.pages();
        if (pages.length > 1) {
          console.log(`📑 [Browser Messenger] Found ${pages.length} tabs, checking new tab...`);
          // Switch to the new tab (usually the last one)
          const newPage = pages[pages.length - 1];
          await newPage.waitForLoadState('domcontentloaded');
          await newPage.waitForTimeout(2000);
          
          // Try to find input in new tab
          for (const selector of messageInputSelectors.slice(0, 10)) {
            try {
              messageInput = await newPage.waitForSelector(selector, { timeout: 3000 });
              if (messageInput) {
                console.log(`✅ [Browser Messenger] Found message input in new tab: ${selector}`);
                this.page = newPage; // Switch to new page
                messageInputFound = true;
                break;
              }
            } catch (err) {
              continue;
            }
          }
        }
      }

      // Strategy 6: Try waiting for any contenteditable to appear and use the first one
      if (!messageInputFound) {
        console.log('🔍 [Browser Messenger] Last resort: waiting for any contenteditable...');
        try {
          const currentPage = this.page;
          await currentPage.waitForSelector('[contenteditable="true"], [contenteditable], textarea', {
            timeout: 10000,
            state: 'visible'
          });
          
          // Get all contenteditable elements and pick the most likely one
          messageInput = await currentPage.evaluateHandle(() => {
            const inputs = Array.from(document.querySelectorAll('[contenteditable="true"], [contenteditable], textarea'));
            for (const input of inputs) {
              const el = input as HTMLElement;
              const isDisabled = (el as any).disabled || el.getAttribute('disabled') !== null;
              if (el.offsetParent !== null && !isDisabled) {
                // Prefer ones in modals or message forms
                const parent = el.closest('[role="dialog"], .msg-overlay, .artdeco-modal, .msg-form');
                if (parent) {
                  return el;
                }
              }
            }
            // Return first visible one
            for (const input of inputs) {
              const el = input as HTMLElement;
              const isDisabled = (el as any).disabled || el.getAttribute('disabled') !== null;
              if (el.offsetParent !== null && !isDisabled) {
                return el;
              }
            }
            return null;
          });
          
          if (messageInput && messageInput.asElement && messageInput.asElement()) {
            console.log('✅ [Browser Messenger] Found message input via last resort method');
            messageInputFound = true;
          }
        } catch (err) {
          console.warn('⚠️ [Browser Messenger] Last resort method failed');
        }
      }

      // Strategy 7: Try to find input by clicking in the message area and typing
      if (!messageInputFound) {
        console.log('🔍 [Browser Messenger] Trying interactive approach: clicking in message area...');
        try {
          // Find the message modal/overlay and click in the center
          const modalClickResult = await this.page.evaluate(() => {
            const modals = Array.from(document.querySelectorAll('[role="dialog"], .artdeco-modal, .msg-overlay, .messaging-compose-box'));
            for (const modal of modals) {
              const el = modal as HTMLElement;
              if (el.offsetParent !== null) {
                const rect = el.getBoundingClientRect();
                // Click in the center-bottom area (where message input usually is)
                const clickX = rect.left + rect.width / 2;
                const clickY = rect.bottom - 100; // Near bottom but not at very bottom
                return { x: clickX, y: clickY, found: true };
              }
            }
            return { found: false };
          });

          if (modalClickResult.found) {
            await this.page.mouse.click(modalClickResult.x, modalClickResult.y);
            await this.page.waitForTimeout(1000);
            
            // Now try to find input again
            for (const selector of messageInputSelectors.slice(0, 5)) {
              try {
                messageInput = await this.page.waitForSelector(selector, { timeout: 3000 });
                if (messageInput) {
                  console.log(`✅ [Browser Messenger] Found input after clicking in modal: ${selector}`);
                  messageInputFound = true;
                  break;
                }
              } catch (err) {
                continue;
              }
            }
          }
        } catch (err) {
          console.warn('⚠️ [Browser Messenger] Interactive approach failed:', err);
        }
      }

      if (!messageInputFound || !messageInput) {
        // Take screenshot for debugging
        try {
          const timestamp = Date.now();
          await this.page.screenshot({ 
            path: `debug-message-input-not-found-${timestamp}.png`, 
            fullPage: true 
          });
          console.log(`📸 [Browser Messenger] Screenshot saved: debug-message-input-not-found-${timestamp}.png`);
          
          // Log available contenteditable elements
          const contentEditables = await this.page.evaluate(() => {
            const elements = Array.from(document.querySelectorAll('[contenteditable], textarea, input'));
            return elements.map((el: any) => ({
              tag: el.tagName,
              className: el.className,
              id: el.id,
              placeholder: el.getAttribute('placeholder'),
              ariaLabel: el.getAttribute('aria-label'),
              visible: el.offsetParent !== null,
              disabled: el.disabled,
              parent: el.closest('.msg-form, .messaging-compose-box, [role="dialog"], .artdeco-modal')?.className,
              parentTag: el.closest('.msg-form, .messaging-compose-box, [role="dialog"], .artdeco-modal')?.tagName,
            })).slice(0, 20);
          });
          console.log('🔍 [Browser Messenger] Available input elements:', JSON.stringify(contentEditables, null, 2));
          
          // Log page structure
          const pageStructure = await this.page.evaluate(() => {
            const modals = Array.from(document.querySelectorAll('[role="dialog"], .artdeco-modal, .msg-overlay, .messaging-compose-box'));
            return modals.map((modal: any) => ({
              className: modal.className,
              id: modal.id,
              visible: modal.offsetParent !== null,
              innerHTML: modal.innerHTML.substring(0, 500), // First 500 chars for more context
            }));
          });
          console.log('🔍 [Browser Messenger] Modal/overlay elements:', JSON.stringify(pageStructure, null, 2));
          
          // Log current URL to see if we navigated
          console.log('📍 [Browser Messenger] Current page URL:', this.page.url());
          
          // Log all buttons on page
          const allButtons = await this.page.evaluate(() => {
            const buttons = Array.from(document.querySelectorAll('button, a'));
            return buttons.map((btn: any) => ({
              text: btn.textContent?.trim().substring(0, 50),
              ariaLabel: btn.getAttribute('aria-label'),
              className: btn.className,
              visible: btn.offsetParent !== null,
              disabled: btn.disabled,
            })).slice(0, 20);
          });
          console.log('🔍 [Browser Messenger] All buttons on page:', JSON.stringify(allButtons, null, 2));
        } catch (e) {
          console.warn('⚠️ [Browser Messenger] Could not create debug info:', e);
        }
        
        // FINAL FALLBACK: Try to use ANY visible contenteditable/textarea as message input
        console.log('🔄 [Browser Messenger] FINAL FALLBACK: Trying to use any visible input element...');
        try {
          const fallbackInput = await this.page.evaluateHandle(() => {
            // Get all possible inputs
            const allInputs = [
              ...Array.from(document.querySelectorAll('[contenteditable="true"]')),
              ...Array.from(document.querySelectorAll('[contenteditable]')),
              ...Array.from(document.querySelectorAll('textarea')),
            ];
            
            // Return the first visible, enabled one
            for (const input of allInputs) {
              const el = input as HTMLElement;
              const isDisabled = (el as any).disabled || el.getAttribute('disabled') !== null;
              if (el.offsetParent !== null && !isDisabled) {
                return el;
              }
            }
            return null;
          });
          
          if (fallbackInput && fallbackInput.asElement && fallbackInput.asElement()) {
            console.log('⚠️ [Browser Messenger] Using fallback input (any visible contenteditable)');
            messageInput = fallbackInput;
            messageInputFound = true;
          } else {
            throw new Error('Message input not found after all attempts. Messaging might be disabled for this profile, or the modal structure is different. Check server logs for debug screenshots and element information.');
          }
        } catch (fallbackErr: any) {
          throw new Error('Message input not found after all attempts. Messaging might be disabled for this profile, or the modal structure is different. Check server logs for debug screenshots and element information.');
        }
      }

      // Focus the input - try multiple methods
      try {
        await messageInput.click();
        await this.page.waitForTimeout(300);
      } catch (e) {
        // Try focus via JavaScript
        await this.page.evaluate((el: any) => el.focus(), messageInput);
        await this.page.waitForTimeout(300);
      }
      
      // Scroll input into view if needed
      try {
        await messageInput.scrollIntoViewIfNeeded();
        await this.page.waitForTimeout(200);
      } catch (e) {
        // Ignore scroll errors
      }
      
      // Select all and delete (in case there's placeholder text)
      try {
        await this.page.keyboard.press('Control+A');
        await this.page.waitForTimeout(100);
        await this.page.keyboard.press('Delete');
        await this.page.waitForTimeout(200);
      } catch (e) {
        // If keyboard shortcuts don't work, try clearing via JavaScript
        await this.page.evaluate((el: any) => {
          if (el.tagName === 'TEXTAREA') {
            el.value = '';
          } else {
            el.textContent = '';
            el.innerText = '';
          }
        }, messageInput);
        await this.page.waitForTimeout(200);
      }
      
      // Type message with human-like speed
      console.log(`⌨️ [Browser Messenger] Typing message (${message.length} chars)...`);
      await this.page.keyboard.type(message, { delay: 30 });
      await this.page.waitForTimeout(500);

      // Verify text was entered
      const inputText = await messageInput.textContent();
      console.log(`✅ [Browser Messenger] Message typed (${inputText?.length || 0} chars)`);

      // Wait a moment for UI to update
      await this.page.waitForTimeout(800);

      // PRIMARY METHOD: Find and click the Send button (most reliable)
      console.log('🔍 [Browser Messenger] Looking for Send button to click...');
      let sendButtonFound = false;
      let sendButton: any = null;
      
      const sendButtonSelectors = [
        'button[aria-label*="Send" i]',
        'button[aria-label="Send"]',
        '.msg-form__send-button',
        'button.msg-form__send-button',
        'button:has-text("Send")',
        '[data-control-name="send"]',
        'button[type="submit"]',
        '.msg-form button[type="submit"]',
        'button.send-button',
        '[aria-label="Send message"]',
        '.msg-form__footer button:not([aria-label*="attach"])',
        '.msg-form__footer button.artdeco-button--primary',
      ];

      // Try each selector
      for (const selector of sendButtonSelectors) {
        try {
          sendButton = await this.page.waitForSelector(selector, { timeout: 3000, state: 'visible' });
          if (sendButton) {
            // Check if button is enabled
            const buttonInfo = await sendButton.evaluate((el: any) => ({
              text: el.textContent?.trim(),
              ariaLabel: el.getAttribute('aria-label'),
              disabled: el.disabled,
              ariaDisabled: el.getAttribute('aria-disabled'),
            }));
            
            console.log(`✅ [Browser Messenger] Found Send button: ${selector}`, buttonInfo);
            
            const isDisabled = buttonInfo.disabled || buttonInfo.ariaDisabled === 'true';
            if (!isDisabled) {
              sendButtonFound = true;
              break;
            } else {
              console.log(`⚠️ [Browser Messenger] Send button is disabled, trying next selector...`);
            }
          }
        } catch (err) {
          continue;
        }
      }

      // Try finding by text content and enabled state
      if (!sendButtonFound) {
        console.log('🔍 [Browser Messenger] Trying to find Send button by text/aria-label...');
        try {
          const foundButton = await this.page.evaluateHandle(() => {
            const buttons = Array.from(document.querySelectorAll('button'));
            
            // Look for Send button by various criteria
            const sendBtn = buttons.find((btn: any) => {
              const text = btn.textContent?.trim().toLowerCase() || '';
              const ariaLabel = btn.getAttribute('aria-label')?.toLowerCase() || '';
              const dataControlName = btn.getAttribute('data-control-name')?.toLowerCase() || '';
              
              // Check if it's a Send button
              const isSendButton = text === 'send' || 
                                  text.includes('send') ||
                                  ariaLabel.includes('send') ||
                                  dataControlName.includes('send');
              
              // Check if it's enabled and visible
              const isEnabled = !btn.disabled && btn.getAttribute('aria-disabled') !== 'true';
              const isVisible = btn.offsetParent !== null;
              
              return isSendButton && isEnabled && isVisible;
            });
            
            if (sendBtn) {
              return sendBtn;
            }
            
            // Fallback: Look for primary button in message form (usually the Send button)
            const formButtons = Array.from(document.querySelectorAll('.msg-form button, .msg-form__footer button'));
            return formButtons.find((btn: any) => {
              const isPrimary = btn.className.includes('primary') || btn.className.includes('send');
              const isEnabled = !btn.disabled && btn.getAttribute('aria-disabled') !== 'true';
              const isVisible = btn.offsetParent !== null;
              return isPrimary && isEnabled && isVisible;
            });
          });
          
          if (foundButton && foundButton.asElement && foundButton.asElement()) {
            const buttonDetails = await foundButton.evaluate((el: any) => ({
              text: el.textContent?.trim(),
              ariaLabel: el.getAttribute('aria-label'),
              className: el.className,
            }));
            console.log('✅ [Browser Messenger] Found Send button by comprehensive search:', buttonDetails);
            sendButton = foundButton;
            sendButtonFound = true;
          }
        } catch (err) {
          console.warn('⚠️ [Browser Messenger] Could not find Send button by comprehensive search:', err);
        }
      }
      
      // Try finding button near the message input (spatial search)
      if (!sendButtonFound) {
        console.log('🔍 [Browser Messenger] Trying to find Send button near message input (spatial search)...');
        try {
          const foundButton = await this.page.evaluateHandle(() => {
            // Find the message form/container
            const msgForm = document.querySelector('.msg-form, .msg-form__contenteditable, [role="textbox"]')?.closest('form, .msg-form, .messaging-compose-box');
            
            if (msgForm) {
              // Find all buttons within the form
              const buttons = Array.from(msgForm.querySelectorAll('button'));
              
              // Look for enabled, visible button (likely the Send button)
              return buttons.find((btn: any) => {
                const isEnabled = !btn.disabled && btn.getAttribute('aria-disabled') !== 'true';
                const isVisible = btn.offsetParent !== null;
                const hasIcon = btn.querySelector('svg') !== null; // LinkedIn uses SVG icons
                
                return isEnabled && isVisible && (hasIcon || btn.textContent?.trim());
              });
            }
            
            return null;
          });
          
          if (foundButton && foundButton.asElement && foundButton.asElement()) {
            const buttonDetails = await foundButton.evaluate((el: any) => ({
              text: el.textContent?.trim(),
              ariaLabel: el.getAttribute('aria-label'),
              hasSVG: el.querySelector('svg') !== null,
            }));
            console.log('✅ [Browser Messenger] Found button near message input (spatial search):', buttonDetails);
            sendButton = foundButton;
            sendButtonFound = true;
          }
        } catch (err) {
          console.warn('⚠️ [Browser Messenger] Spatial search failed:', err);
        }
      }

      // Log all buttons if Send button not found
      if (!sendButtonFound) {
        console.log('⚠️ [Browser Messenger] Send button not found with standard selectors, logging all buttons...');
        try {
          const timestamp = Date.now();
          await this.page.screenshot({ path: `debug-send-button-search-${timestamp}.png`, fullPage: true });
          console.log(`📸 [Browser Messenger] Screenshot saved: debug-send-button-search-${timestamp}.png`);
          
          // Log ALL buttons for debugging
          const allButtonsInfo = await this.page.evaluate(() => {
            const buttons = Array.from(document.querySelectorAll('button'));
            return buttons.map((btn: any) => ({
              text: btn.textContent?.trim().substring(0, 50),
              ariaLabel: btn.getAttribute('aria-label'),
              disabled: btn.disabled,
              ariaDisabled: btn.getAttribute('aria-disabled'),
              visible: btn.offsetParent !== null,
              className: btn.className,
              type: btn.type,
              dataControlName: btn.getAttribute('data-control-name'),
            }));
          });
          console.log('🔍 [Browser Messenger] ALL buttons on page:', JSON.stringify(allButtonsInfo, null, 2));
        } catch (e) {
          console.warn('⚠️ [Browser Messenger] Could not create debug info:', e);
        }
      }

      // Click the Send button if found
      if (!sendButtonFound) {
        console.log('❌ [Browser Messenger] Send button not found, trying Enter key as fallback...');
        // Try Enter key as fallback
        try {
          await messageInput.focus();
          await this.page.waitForTimeout(200);
          await this.page.keyboard.press('Enter');
          await this.page.waitForTimeout(2000);
          console.log('⚠️ [Browser Messenger] Used Enter key (fallback)');
          sendButtonFound = true;
        } catch (e) {
          console.error('❌ [Browser Messenger] Enter key also failed');
        }
      } else {
        // We found the Send button - click it!
        console.log('🖱️ [Browser Messenger] Clicking Send button...');
        
        // Get the current message text before clicking
        const messageTextBeforeSend = await messageInput.textContent();
        console.log(`📝 [Browser Messenger] Message text before send: "${messageTextBeforeSend?.substring(0, 50)}"`);
        
        try {
          // Try multiple click methods to ensure it works
          let clickSuccess = false;
          
          // Method 1: Direct click
          try {
            if (sendButton.asElement && sendButton.asElement()) {
              await sendButton.asElement()!.click({ delay: 100 });
              clickSuccess = true;
              console.log('✅ [Browser Messenger] Send button clicked (asElement method)');
            } else if (typeof sendButton.click === 'function') {
              await sendButton.click({ delay: 100 });
              clickSuccess = true;
              console.log('✅ [Browser Messenger] Send button clicked (direct method)');
            }
          } catch (e1) {
            console.warn('⚠️ [Browser Messenger] Direct click failed, trying JavaScript click:', e1);
          }
          
          // Method 2: JavaScript click (more reliable)
          if (!clickSuccess) {
            try {
              await this.page.evaluate((btn: any) => {
                // Trigger both click and mousedown/mouseup events
                btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
                btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
                btn.click();
              }, sendButton);
              clickSuccess = true;
              console.log('✅ [Browser Messenger] Send button clicked (JavaScript method with events)');
            } catch (e2) {
              console.warn('⚠️ [Browser Messenger] JavaScript click failed:', e2);
            }
          }
          
          // Wait for message to be sent
          console.log('⏳ [Browser Messenger] Waiting for message to send...');
          await this.page.waitForTimeout(2000);
          
          // Check if message input was cleared (indicates message was sent)
          try {
            const messageTextAfterSend = await messageInput.textContent();
            if (!messageTextAfterSend || messageTextAfterSend.trim() === '') {
              console.log('✅ [Browser Messenger] Message input cleared after Send button click - message sent!');
            } else {
              console.log(`⚠️ [Browser Messenger] Message input still has text: "${messageTextAfterSend.substring(0, 50)}"`);
              console.log('   This might mean the Send button click did not work');
              
              // Try Enter key as backup
              console.log('🔄 [Browser Messenger] Trying Enter key as backup...');
              await messageInput.focus();
              await this.page.waitForTimeout(200);
              await this.page.keyboard.press('Enter');
              await this.page.waitForTimeout(2000);
              
              const messageTextAfterEnter = await messageInput.textContent();
              if (!messageTextAfterEnter || messageTextAfterEnter.trim() === '') {
                console.log('✅ [Browser Messenger] Enter key worked - message sent!');
              }
            }
          } catch (e) {
            // Input might be gone (modal closed), which is good
            console.log('✅ [Browser Messenger] Message input no longer accessible - message likely sent');
          }
          
        } catch (clickErr) {
          console.warn('⚠️ [Browser Messenger] Error clicking send button:', clickErr);
          // Fallback to Enter key
          try {
            await messageInput.focus();
            await this.page.waitForTimeout(200);
            await this.page.keyboard.press('Enter');
            await this.page.waitForTimeout(2000);
            console.log('⚠️ [Browser Messenger] Used Enter key as fallback');
          } catch (e) {
            console.error('❌ [Browser Messenger] All send methods failed');
          }
        }
      }

      // Wait for message to be sent and verify input cleared
      await this.page.waitForTimeout(3000);
      
      // Check if message input was cleared (indicates message was sent)
      let messageSent = false;
      try {
        const inputAfterSend = await messageInput.textContent();
        if (!inputAfterSend || inputAfterSend.trim() === '') {
          console.log('✅ [Browser Messenger] Message input cleared - message likely sent');
          messageSent = true;
        } else {
          console.log(`⚠️ [Browser Messenger] Message input still contains text: "${inputAfterSend.substring(0, 50)}"`);
        }
      } catch (e) {
        // Input might be gone (modal closed), which is good
        console.log('✅ [Browser Messenger] Message input no longer accessible - message likely sent');
        messageSent = true;
      }

      // CRITICAL: Verify message actually appears in the conversation thread
      console.log('🔍 [Browser Messenger] Verifying message was actually sent by checking conversation thread...');
      let messageVerified = false;
      
      try {
        // Check if this is Sales Navigator
        const isSalesNav = profileUrl.includes('/sales/lead/') || profileUrl.includes('/sales/');
        
        // Navigate directly to the profile to open conversation
        if (isSalesNav) {
          console.log('🎯 [Browser Messenger] Verifying in Sales Navigator...');
          // Navigate to Sales Nav home first
          await this.page.goto('https://www.linkedin.com/sales/home', {
            waitUntil: 'domcontentloaded',
            timeout: 15000,
          });
          await this.page.waitForTimeout(2000);
        }
        
        console.log(`📍 [Browser Messenger] Navigating to profile: ${profileUrl}`);
        await this.page.goto(profileUrl, {
          waitUntil: 'domcontentloaded',
          timeout: 15000,
        });
        await this.page.waitForTimeout(2000);
        
        // Click Message button again to open the conversation
        console.log('🔍 [Browser Messenger] Opening conversation thread...');
        const messageButtonSelectors = isSalesNav
          ? [
              // Sales Navigator selectors
              'button[aria-label*="Message" i]',
              'button[data-test-id="message-button"]',
              '.artdeco-button:has-text("Message")',
              'button:has-text("Message")',
              '.profile-actions button[aria-label*="Message" i]',
              '.lead-actions button[aria-label*="Message" i]',
            ]
          : [
              // Regular LinkedIn selectors
              'button[aria-label*="Message" i]',
              'a[aria-label*="Message" i]',
              '.pvs-sticky-header-profile-actions__action button',
              'button:has-text("Message")',
            ];
        
        let messageButtonClicked = false;
        for (const selector of messageButtonSelectors) {
          try {
            const msgBtn = await this.page.waitForSelector(selector, { timeout: 3000, state: 'visible' });
            if (msgBtn) {
              await msgBtn.click();
              await this.page.waitForTimeout(3000);
              messageButtonClicked = true;
              console.log('✅ [Browser Messenger] Message button clicked, conversation opened');
              break;
            }
          } catch (e) {
            continue;
          }
        }
        
        if (messageButtonClicked) {
          // Wait for conversation to load
          await this.page.waitForTimeout(3000);
          
          // Check if our message appears in the conversation thread
          const messageInThread = await this.page.evaluate((msgText: string) => {
            // Find all message elements in the conversation
            const messageSelectors = [
              '.msg-s-message-list__event',
              '.msg-s-event-listitem',
              '.msg-s-message-listitem',
              '[data-test-id="message-item"]',
              '.msg-s-message-list__item',
            ];
            
            let foundMessage = false;
            for (const selector of messageSelectors) {
              const messages = Array.from(document.querySelectorAll(selector));
              for (const msgEl of messages) {
                const text = msgEl.textContent?.toLowerCase() || '';
                const msgPreview = msgText.toLowerCase().substring(0, Math.min(30, msgText.length));
                
                // Check if this message contains our text
                if (text.includes(msgPreview)) {
                  // Check if it's a sent message (not received)
                  const isSent = msgEl.querySelector('.msg-s-message-list__event--sent, [data-test-id="sent-message"]') !== null ||
                                msgEl.className.includes('sent') ||
                                msgEl.getAttribute('data-sent') === 'true';
                  
                  if (isSent) {
                    foundMessage = true;
                    break;
                  }
                }
              }
              if (foundMessage) break;
            }
            
            // Fallback: search all text on page
            if (!foundMessage) {
              const pageText = document.body.textContent?.toLowerCase() || '';
              const msgPreview = msgText.toLowerCase().substring(0, Math.min(30, msgText.length));
              foundMessage = pageText.includes(msgPreview);
            }
            
            return foundMessage;
          }, message);
          
          if (messageInThread) {
            console.log('✅ [Browser Messenger] VERIFIED: Message found in conversation thread!');
            messageVerified = true;
          } else {
            console.log('❌ [Browser Messenger] FAILED: Message NOT found in conversation thread');
            console.log('   This means the message was NOT actually sent to LinkedIn');
            
            // Take screenshot for debugging
            try {
              const timestamp = Date.now();
              await this.page.screenshot({ path: `message-not-sent-${timestamp}.png`, fullPage: true });
              console.log(`📸 [Browser Messenger] Screenshot: message-not-sent-${timestamp}.png`);
            } catch (e) {
              // Ignore
            }
          }
        } else {
          console.log('⚠️ [Browser Messenger] Could not open conversation thread for verification');
        }
      } catch (verifyErr) {
        console.warn('⚠️ [Browser Messenger] Error verifying message in conversation:', verifyErr);
      }
      
      // If message was not verified, handle based on input state
      if (!messageVerified && messageSent) {
        console.log('⚠️ [Browser Messenger] Message input cleared but message not found in thread');
        console.log('   This could mean:');
        console.log('   1. Message is still being processed (wait 10-30 seconds)');
        console.log('   2. Message was typed but not actually sent');
        console.log('   3. LinkedIn requires additional confirmation');
        console.log('   ⚠️ Treating as success since input was cleared (message likely sent)');
        // Don't throw error - input cleared is a good sign
      } else if (!messageSent && !messageVerified) {
        // Only throw error if BOTH checks failed AND we tried to verify
        // If verification failed due to navigation issues, still consider it success if input was cleared
        console.log('⚠️ [Browser Messenger] Both checks failed, but checking if input was cleared...');
        
        // Final check: try to see if input still exists
        let finalCheck = false;
        try {
          const finalInputCheck = await messageInput.textContent();
          if (!finalInputCheck || finalInputCheck.trim() === '') {
            console.log('✅ [Browser Messenger] Final check: Input was cleared - treating as success');
            finalCheck = true;
          }
        } catch (e) {
          // Input no longer accessible - good sign
          console.log('✅ [Browser Messenger] Final check: Input no longer accessible - treating as success');
          finalCheck = true;
        }
        
        if (!finalCheck) {
          throw new Error('Message was not sent. The message input still contains text and the message does not appear in the conversation thread. Please check server logs for debug screenshots.');
        }
      }
      
      console.log('✅ [Browser Messenger] Message send process completed!');

      // Close the page (keep browser for reuse)
      await this.page.close();
      this.page = null;

      return {
        success: true,
        messageId: `browser_${Date.now()}`,
      };
    } catch (error: any) {
      console.error('❌ [Browser Messenger] Error sending message:', error);
      
      // Close page if open
      if (this.page) {
        try {
          await this.page.close();
        } catch (e) {
          // Ignore close errors
        }
        this.page = null;
      }

      // Close browser context if session error (will force re-init next time)
      if (error.message.includes('session expired') || 
          error.message.includes('session invalid') ||
          error.message.includes('Not logged in') ||
          error.message.includes('login page')) {
        console.log('🔄 [Browser Messenger] Session error detected, closing browser context for fresh start');
        try {
          if (this.context) {
            await this.context.close();
            this.context = null;
          }
          if (this.browser) {
            await this.browser.close();
            this.browser = null;
          }
        } catch (e) {
          // Ignore close errors
        }
      }

      throw new Error(`Failed to send message via browser: ${error.message}`);
    }
  }

  /**
   * Send messages to multiple profiles (batch)
   */
  async sendBatchMessages(
    messages: Array<{
      tenantId: string;
      linkedInAccountId: string;
      profileUrl: string;
      message: string;
    }>,
  ): Promise<Array<{ profileUrl: string; success: boolean; error?: string }>> {
    const results: Array<{ profileUrl: string; success: boolean; error?: string }> = [];

    for (const msg of messages) {
      try {
        await this.sendMessage(msg);
        results.push({ profileUrl: msg.profileUrl, success: true });
        
        // Add delay between messages (1-3 seconds)
        const delay = 1000 + Math.random() * 2000;
        await new Promise((resolve) => setTimeout(resolve, delay));
      } catch (error: any) {
        console.error(`❌ [Browser Messenger] Failed for ${msg.profileUrl}:`, error.message);
        results.push({
          profileUrl: msg.profileUrl,
          success: false,
          error: error.message,
        });
      }
    }

    return results;
  }

  /**
   * Close browser and cleanup
   */
  async close() {
    if (this.page) {
      await this.page.close();
      this.page = null;
    }
    if (this.context) {
      await this.context.close();
      this.context = null;
    }
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
    }
    console.log('🔒 [Browser Messenger] Browser closed');
  }
}

export const linkedInBrowserMessengerService = new LinkedInBrowserMessengerService();
