import axios from 'axios';
import { prisma } from '../../db/prisma/client.js';
import { unipileConfig } from '../../config/unipile.js';

/**
 * Post Engagement Service
 * Handles liking LinkedIn posts to increase connection acceptance rate (Step 4D)
 * 
 * This service:
 * 1. Gets a prospect's recent posts from Unipile
 * 2. Filters to only original posts (not reposts)
 * 3. Sorts by date (newest first)
 * 4. Likes the top 2 posts with random delays
 */

interface LinkedInPost {
  id: string;
  post_id?: string;
  provider_id?: string;
  text?: string;
  content?: string;
  created_at?: string;
  timestamp?: string;
  date?: string;
  is_repost?: boolean;
  is_share?: boolean;
  reshared?: boolean;
  original_post?: any;
  author?: {
    id?: string;
    name?: string;
  };
}

interface LikeResult {
  success: boolean;
  postId: string;
  error?: string;
}

class PostEngagementService {
  /**
   * Get random delay between min and max milliseconds
   */
  private getRandomDelay(minMs: number, maxMs: number): number {
    return Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
  }

  /**
   * Sleep for specified milliseconds
   */
  private async sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Build the Unipile API URL
   */
  private getApiUrl(): string {
    let apiUrl = unipileConfig.dsn;
    if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
      apiUrl = `https://${apiUrl}`;
    }
    return apiUrl.replace(/\/$/, '');
  }

  /**
   * Get recent posts for a LinkedIn user via Unipile API
   * 
   * @param accountId - The Unipile account ID (your LinkedIn account)
   * @param profileId - The LinkedIn profile ID of the person whose posts to fetch
   * @returns Array of posts
   */
  async getUserPosts(accountId: string, profileId: string): Promise<LinkedInPost[]> {
    const apiUrl = this.getApiUrl();
    
    try {
      console.log(`[PostEngagement] Fetching posts for profile: ${profileId}`);
      
      // Try multiple endpoint formats that Unipile might support
      const endpointsToTry = [
        `${apiUrl}/api/v1/users/${profileId}/posts`,
        `${apiUrl}/api/v1/linkedin/users/${profileId}/posts`,
        `${apiUrl}/api/v1/posts?author_id=${profileId}&account_id=${accountId}`,
        `${apiUrl}/api/v1/linkedin/posts?profile_id=${profileId}&account_id=${accountId}`,
      ];

      for (const endpoint of endpointsToTry) {
        try {
          const response = await axios.get(endpoint, {
            headers: {
              'X-API-KEY': unipileConfig.accessToken,
              'Content-Type': 'application/json',
            },
            params: {
              account_id: accountId,
              limit: 10, // Get more than we need to filter
            },
            timeout: 30000,
          });

          if (response.data) {
            const posts = response.data.items || response.data.data || response.data.posts || response.data || [];
            if (Array.isArray(posts) && posts.length > 0) {
              console.log(`[PostEngagement] ✅ Found ${posts.length} posts from ${endpoint}`);
              return posts;
            }
          }
        } catch (endpointError: any) {
          console.log(`[PostEngagement] Endpoint ${endpoint} failed: ${endpointError.message}`);
          continue;
        }
      }

      console.log(`[PostEngagement] No posts found for profile ${profileId}`);
      return [];
    } catch (error: any) {
      console.error(`[PostEngagement] ❌ Failed to fetch posts:`, error.message);
      return [];
    }
  }

  /**
   * Filter posts to get only original posts (not reposts/shares)
   * 
   * @param posts - Array of posts from getUserPosts
   * @returns Filtered array of original posts, sorted by date (newest first)
   */
  filterOriginalPosts(posts: LinkedInPost[]): LinkedInPost[] {
    // Filter out reposts/shares
    const originalPosts = posts.filter(post => {
      // Check various repost indicators
      const isRepost = 
        post.is_repost === true ||
        post.is_share === true ||
        post.reshared === true ||
        post.original_post !== undefined && post.original_post !== null;
      
      return !isRepost;
    });

    // Sort by date (newest first)
    const sortedPosts = originalPosts.sort((a, b) => {
      const dateA = new Date(a.created_at || a.timestamp || a.date || 0);
      const dateB = new Date(b.created_at || b.timestamp || b.date || 0);
      return dateB.getTime() - dateA.getTime();
    });

    console.log(`[PostEngagement] Filtered ${posts.length} posts to ${sortedPosts.length} original posts`);
    return sortedPosts;
  }

  /**
   * Like a post via Unipile API
   * 
   * @param accountId - The Unipile account ID (your LinkedIn account)
   * @param postId - The post ID to like
   * @returns Success result
   */
  async likePost(accountId: string, postId: string): Promise<LikeResult> {
    const apiUrl = this.getApiUrl();
    
    try {
      console.log(`[PostEngagement] Liking post: ${postId}`);
      
      // Try multiple endpoint formats for liking
      const endpointsToTry = [
        {
          url: `${apiUrl}/api/v1/posts/${postId}/react`,
          method: 'POST',
          body: { account_id: accountId, reaction: 'LIKE' }
        },
        {
          url: `${apiUrl}/api/v1/posts/${postId}/like`,
          method: 'POST',
          body: { account_id: accountId }
        },
        {
          url: `${apiUrl}/api/v1/linkedin/posts/${postId}/react`,
          method: 'POST',
          body: { account_id: accountId, reaction_type: 'LIKE' }
        },
        {
          url: `${apiUrl}/api/v1/linkedin/react`,
          method: 'POST',
          body: { account_id: accountId, post_id: postId, reaction: 'LIKE' }
        },
      ];

      for (const endpoint of endpointsToTry) {
        try {
          const response = await axios({
            method: endpoint.method,
            url: endpoint.url,
            headers: {
              'X-API-KEY': unipileConfig.accessToken,
              'Content-Type': 'application/json',
            },
            data: endpoint.body,
            timeout: 30000,
          });

          if (response.status >= 200 && response.status < 300) {
            console.log(`[PostEngagement] ✅ Successfully liked post ${postId}`);
            return { success: true, postId };
          }
        } catch (endpointError: any) {
          const status = endpointError.response?.status;
          const message = endpointError.response?.data?.message || endpointError.message;
          
          // If already liked, consider it a success
          if (status === 409 || message?.toLowerCase().includes('already')) {
            console.log(`[PostEngagement] Post ${postId} already liked`);
            return { success: true, postId };
          }
          
          console.log(`[PostEngagement] Endpoint ${endpoint.url} failed: ${message}`);
          continue;
        }
      }

      return { 
        success: false, 
        postId, 
        error: 'All like endpoints failed' 
      };
    } catch (error: any) {
      console.error(`[PostEngagement] ❌ Failed to like post:`, error.message);
      return { 
        success: false, 
        postId, 
        error: error.message 
      };
    }
  }

  /**
   * Like a prospect's recent posts with random delays (Step 4D complete flow)
   * 
   * This method:
   * 1. Gets the prospect's recent posts
   * 2. Filters to original posts only
   * 3. Takes the top 2 posts
   * 4. Likes each with 10-60 second random delay between them
   * 
   * @param accountId - The Unipile account ID (your LinkedIn account)
   * @param profileId - The LinkedIn profile ID of the prospect
   * @param linkedInAccountId - The database ID of the LinkedIn account (for tracking)
   * @returns Results of liking operation
   */
  async likeProspectPosts(
    accountId: string, 
    profileId: string,
    linkedInAccountId?: string
  ): Promise<{
    success: boolean;
    postsLiked: number;
    results: LikeResult[];
    error?: string;
  }> {
    try {
      console.log(`[PostEngagement] Starting post engagement for profile: ${profileId}`);

      // Step 8: Get their posts
      const posts = await this.getUserPosts(accountId, profileId);
      
      if (posts.length === 0) {
        console.log(`[PostEngagement] No posts found for profile ${profileId}`);
        return {
          success: true,
          postsLiked: 0,
          results: [],
          error: 'No posts found'
        };
      }

      // Step 9: Filter posts - only original posts, sorted by date, take top 2
      const filteredPosts = this.filterOriginalPosts(posts);
      const topPosts = filteredPosts.slice(0, 2);
      
      if (topPosts.length === 0) {
        console.log(`[PostEngagement] No original posts found for profile ${profileId}`);
        return {
          success: true,
          postsLiked: 0,
          results: [],
          error: 'No original posts found'
        };
      }

      console.log(`[PostEngagement] Will like ${topPosts.length} posts`);

      // Step 10: Loop and like with random delays
      const results: LikeResult[] = [];
      
      for (let i = 0; i < topPosts.length; i++) {
        const post = topPosts[i];
        const postId = post.id || post.post_id || post.provider_id;
        
        if (!postId) {
          console.log(`[PostEngagement] Skipping post without ID`);
          continue;
        }

        // Wait 10-60 seconds randomly before liking (except for first post)
        if (i > 0) {
          const delay = this.getRandomDelay(10000, 60000); // 10-60 seconds
          console.log(`[PostEngagement] Waiting ${Math.round(delay / 1000)}s before liking next post...`);
          await this.sleep(delay);
        }

        // Like the post
        const result = await this.likePost(accountId, postId);
        results.push(result);
      }

      // Update daily usage tracking if we have the account ID
      if (linkedInAccountId) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        
        const successfulLikes = results.filter(r => r.success).length;
        
        try {
          await prisma.dailyAccountUsage.upsert({
            where: {
              linkedInAccountId_date: {
                linkedInAccountId,
                date: today,
              },
            },
            update: {
              postsLikedToday: { increment: successfulLikes },
            },
            create: {
              linkedInAccountId,
              date: today,
              postsLikedToday: successfulLikes,
            },
          });
        } catch (trackingError: any) {
          console.warn(`[PostEngagement] Failed to update usage tracking:`, trackingError.message);
        }
      }

      const successCount = results.filter(r => r.success).length;
      console.log(`[PostEngagement] ✅ Completed: ${successCount}/${results.length} posts liked`);

      return {
        success: true,
        postsLiked: successCount,
        results,
      };
    } catch (error: any) {
      console.error(`[PostEngagement] ❌ Failed to engage with posts:`, error.message);
      return {
        success: false,
        postsLiked: 0,
        results: [],
        error: error.message,
      };
    }
  }
}

export const postEngagementService = new PostEngagementService();

