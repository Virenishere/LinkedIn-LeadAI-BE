// src/modules/auth/user/user.service.ts
import { prisma } from '../../../db/prisma/client.js';
import crypto from 'crypto';
import {
  hashPassword,
  comparePassword,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../../../utils/auth.js';
import sendSignupEmail from '../../../utils/sendSignupEmail.js';
import { tokenService } from '../tokens/token.service.js';
import { catchupFetchService } from '../../linkedin/catchup-fetch.service.js';
import { catchupScraper } from '../../linkedin/catchup-scraper.service.js';

export class UserService {
  // STEP 1 — SEND SIGNUP EMAIL
  // STEP 6 — GET ALL USERS (ADMIN)
  async getAllUsers() {
    const users = await prisma.user.findMany({
      orderBy: {
        createdAt: 'desc',
      },
      select: {
        id: true,
        email: true,
        phone: true,
        role: true,
        isVerified: true,
        tenantId: true,
        createdAt: true,
        updatedAt: true,
        tenant: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    return users;
  }

  async getPlan(tenantId: string) {
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      include: { subscription: true },
    });

    if (!tenant) throw new Error('Tenant not found');

    return {
      plan: tenant.subscriptionTier,
      status: tenant.subscriptionStatus,
      limits: {
        connections: tenant.monthlyConnectionLimit,
        messages: tenant.monthlyMessageLimit,
      },
      expiresAt: tenant.subscription?.expiresAt ?? null,
    };
  }

  async sendSignupLink(email: string) {
    const signupToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    let user = await prisma.user.findUnique({ where: { email } });

    if (user) {
      user = await prisma.user.update({
        where: { email },
        data: {
          signupToken,
          signupTokenExpires: expiresAt,
          isVerified: false,
        },
      });
    } else {
      // Create tenant and user in a transaction
      // We need to create tenant first, but ownerId is required
      // So we'll use a temporary UUID that we'll update after user creation
      const tempOwnerId = crypto.randomUUID();

      // Extract email prefix for tenant name/slug, with fallback
      const emailPrefix = email.split('@')[0] || email.substring(0, 20) || 'user';
      const tenantName = emailPrefix;
      const tenantSlug = `${emailPrefix.toLowerCase().replace(/[^a-z0-9-]/g, '-')}-${Date.now()}`;

      const result = await prisma.$transaction(async (tx) => {
        // Create tenant with temporary ownerId
        const tenant = await tx.tenant.create({
          data: {
            name: tenantName, // Use email prefix as tenant name
            slug: tenantSlug,
            ownerId: tempOwnerId, // Temporary, will be updated
          },
        });

        // Create user with the tenant
        const newUser = await tx.user.create({
          data: {
            email,
            signupToken,
            signupTokenExpires: expiresAt,
            isVerified: false,
            role: 'OPERATOR',
            tenantId: tenant.id,
          },
        });

        // Update tenant with actual ownerId
        await tx.tenant.update({
          where: { id: tenant.id },
          data: { ownerId: newUser.id },
        });

        return newUser;
      });

      user = result;
    }

    const signupUrl = `${process.env.CLIENT_URL}/auth/signup/?token=${signupToken}`;

    await sendSignupEmail(email, signupUrl, signupToken, user.id);

    return { signupUrl, existingUser: !!user };
  }

  // STEP 2 — COMPLETE SIGNUP
  async completeSignup(data: { token: string; password: string; phone: string }) {
    const user = await prisma.user.findFirst({
      where: {
        signupToken: data.token,
        signupTokenExpires: { gt: new Date() },
      },
    });

    if (!user) throw new Error('Invalid or expired token');

    // Prevent reusing token if user already has a password
    if (user.password) {
      throw new Error('Signup already completed. Please login instead.');
    }

    const hashed = await hashPassword(data.password);

    // Update user data
    const updatedUser = await prisma.user.update({
      where: { id: user.id },
      data: {
        password: hashed,
        phone: data.phone,
        isVerified: true,
        signupToken: null,
        signupTokenExpires: null,
      },
    });

    // 🔥 AUTO-LOGIN HERE
    const accessToken = signAccessToken({ sub: updatedUser.id, role: updatedUser.role });
    const refreshToken = signRefreshToken({ sub: updatedUser.id, role: updatedUser.role });

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await tokenService.createRefreshToken(updatedUser.id, refreshToken, expiresAt);

    return {
      message: 'Signup completed successfully',
      accessToken,
      refreshToken,
      user: updatedUser,
    };
  }

  // STEP 3 — LOGIN USER
  async login(data: { email: string; password: string }) {
    const user = await prisma.user.findUnique({
      where: { email: data.email },
      include: {
        tenant: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    if (!user) throw new Error('Invalid credentials');

    if (!user.password) throw new Error('Please complete signup first');

    const match = await comparePassword(data.password, user.password);
    if (!match) throw new Error('Invalid credentials');

    if (!user.tenantId) {
      throw new Error('User has no tenant associated. Please contact support.');
    }

    // Include tenantId and email in the token payload
    const tokenPayload = {
      sub: user.id,
      role: user.role || 'OPERATOR',
      tenantId: user.tenantId,
      email: user.email,
    };

    const accessToken = signAccessToken(tokenPayload);
    const refreshToken = signRefreshToken(tokenPayload);

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await tokenService.createRefreshToken(user.id, refreshToken, expiresAt);

    // Trigger catchup fetch in background (non-blocking) to fetch today's events
    // This ensures catchup column shows today's anniversaries immediately after login
    this.triggerCatchupFetchForTenant(user.tenantId).catch((error) => {
      console.warn('[Login] Failed to trigger catchup fetch:', error.message);
      // Don't throw - login should succeed even if catchup fetch fails
    });

    return { accessToken, refreshToken, user };
  }

  /**
   * Trigger catchup fetch for all active LinkedIn accounts in a tenant
   * Runs in background, non-blocking - doesn't delay login response
   * This fetches today's catchup/anniversary events to populate the catchup column
   */
  private async triggerCatchupFetchForTenant(tenantId: string) {
    // Run everything in background - don't block login
    setImmediate(async () => {
      try {
        console.log(`[Login Catchup] 🚀 Starting catchup fetch for tenant ${tenantId} to get today's events...`);
        
        // Get all active LinkedIn accounts for this tenant
        const accounts = await prisma.linkedInAccount.findMany({
          where: {
            tenantId,
            isActive: true,
            status: 'OK',
          },
          select: {
            id: true,
            tenantId: true,
            unipileId: true,
          },
        });

        if (accounts.length === 0) {
          console.log(`[Login Catchup] No active LinkedIn accounts found for tenant ${tenantId}`);
          return;
        }

        console.log(`[Login Catchup] Triggering catchup fetch for ${accounts.length} account(s) for tenant ${tenantId} to fetch today's events`);

        // Process each account - fetch catchup data to get today's anniversaries
        const fetchPromises = accounts.map((account) =>
          this.fetchCatchupForAccount(account.id, account.tenantId, account.unipileId).catch((error) => {
            console.warn(`[Login Catchup] Failed to fetch catchup for account ${account.id}:`, error.message);
            return null;
          })
        );

        // Wait for all fetches to complete (but don't block login response)
        const results = await Promise.allSettled(fetchPromises);
        const successful = results.filter((r) => r.status === 'fulfilled' && r.value !== null).length;
        console.log(`[Login Catchup] ✅ Completed: ${successful}/${accounts.length} accounts fetched catchup data successfully`);
      } catch (error: any) {
        console.warn('[Login Catchup] Error triggering catchup fetch:', error.message);
      }
    });
  }

  /**
   * Fetch catchup data for a single account (with fallback to scraper)
   */
  private async fetchCatchupForAccount(accountId: string, tenantId: string, unipileId: string | null) {
    try {
      // Try API fetch first
      let anniversaries: any[] = [];
      
      if (unipileId) {
        try {
          anniversaries = await catchupFetchService.fetchCatchup({
            tenantId,
            accountId,
          });
        } catch (apiError: any) {
          console.log(`[Login Catchup] API fetch failed for account ${accountId}, trying scraper...`);
        }
      }

      // If API returned empty or failed, try scraper
      if (anniversaries.length === 0) {
        try {
          anniversaries = await catchupScraper.scrapeCatchup({
            tenantId,
            accountId,
          });
          console.log(`[Login Catchup] ✅ Scraper found ${anniversaries.length} anniversaries for account ${accountId}`);
        } catch (scraperError: any) {
          // Scraper might fail if cookies aren't set up - that's okay
          console.log(`[Login Catchup] Scraper not available for account ${accountId}: ${scraperError.message}`);
        }
      } else {
        console.log(`[Login Catchup] ✅ API found ${anniversaries.length} anniversaries for account ${accountId}`);
      }
    } catch (error: any) {
      console.warn(`[Login Catchup] Error fetching catchup for account ${accountId}:`, error.message);
    }
  }

  // STEP 4 — REFRESH TOKEN
  async refresh(refreshToken: string | undefined) {
    if (!refreshToken) throw new Error('No token');

    // Verify and decode the refresh token
    const payload = verifyRefreshToken(refreshToken);

    // Fetch the latest user data to ensure tenantId and email are current
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        tenantId: true,
        role: true,
      },
    });

    if (!user) {
      throw new Error('User not found');
    }

    if (!user.tenantId) {
      throw new Error('User has no tenant associated');
    }

    // Create new tokens with updated payload
    const tokenPayload = {
      sub: user.id,
      role: user.role || 'OPERATOR',
      tenantId: user.tenantId,
      email: user.email,
    };

    const newAccessToken = signAccessToken(tokenPayload);
    const newRefreshToken = signRefreshToken(tokenPayload);

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    // Verify the old refresh token exists in database
    const dbToken = await tokenService.findByHash(refreshToken);
    if (!dbToken) throw new Error('Invalid refresh token');

    // Delete old refresh token and create new one
    await tokenService.deleteRefreshToken(refreshToken);
    await tokenService.createRefreshToken(user.id, newRefreshToken, expiresAt);

    return { accessToken: newAccessToken, refreshToken: newRefreshToken };
  }

  // STEP 5 — LOGOUT
  async logout(refreshToken?: string) {
    if (!refreshToken) return;
    await tokenService.deleteRefreshToken(refreshToken);
  }
}

export const userService = new UserService();
