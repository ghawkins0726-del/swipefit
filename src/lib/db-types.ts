export interface Offer {
  id: string;
  buyerId: string;
  sellerId: string;
  itemId: string;
  amount: number;
  counterAmount?: number;   // set when seller counters
  message: string;
  status: 'pending' | 'accepted' | 'declined' | 'countered';
  createdAt: number;
}

export interface Notification {
  id: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  read: boolean;
  payload: string;
  createdAt: number;
}

export interface Order {
  id: string;
  buyerId: string;
  sellerId: string;
  itemId: string;
  amount: number;
  status:
    | 'pending_payment' | 'processing' | 'shipped' | 'delivered'
    | 'completed' | 'refund_requested' | 'refunded' | 'cancelled';
  shippingAddress?: string;
  trackingNumber?: string;
  /** Set when the buyer confirms delivery; starts the 48h refund window (S-R12). */
  deliveredAt?: number;
  refundRequestedAt?: number;
  refundReason?: string;
  refundedAt?: number;
  /** Stripe PaymentIntent for the charge; recorded by the webhook, needed to refund. */
  stripePaymentIntentId?: string;
  /** Checkout session for an unpaid order; lets cancel/sweeper expire it (S-R09). */
  stripeSessionId?: string;
  /** Set on resell orders so cancel/sweeper release the listing, not items.sold (S-R09). */
  resellListingId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ConversationPreview {
  itemId: string;
  itemTitle: string;
  otherUserId: string;
  otherUserName: string;
  otherUserAvatar: string | null;
  lastMessage: string;
  lastMessageAt: number;
  unread: boolean;
}

export interface Message {
  id: string;
  senderId: string;
  senderName: string;
  receiverId: string;
  itemId: string;
  text: string;
  read: boolean;
  createdAt: number;
  // Reply-to
  replyToId: string | null;
  replyToText: string | null;
  replyToSender: string | null;
  // Reactions: emoji → userIds[]
  reactions: Record<string, string[]>;
  // Item context (populated when item_id is a real item, not 'dm')
  itemTitle?: string | null;
  itemImage?: string | null;
  itemPrice?: number | null;
}

// ─── Recommendation engine ─────────────────────────────────────────────────────

export interface TasteProfile {
  userId: string;
  // Style affinities (0–1)
  outdoorScore: number;
  streetwearScore: number;
  luxuryScore: number;
  minimalScore: number;
  preppyScore: number;
  vintageScore: number;
  // Category affinities
  topsScore: number;
  bottomsScore: number;
  dressesScore: number;
  outerwearScore: number;
  shoesScore: number;
  accessoriesScore: number;
  // Price tier affinities
  budgetScore: number;
  midrangeScore: number;
  premiumScore: number;
  luxuryTierScore: number;
  // Condition affinities
  mintConditionScore: number;
  excellentConditionScore: number;
  goodConditionScore: number;
  fairConditionScore: number;
  // Meta
  totalInteractions: number;
  lastInteractionAt: number | null;
  updatedAt: number;
}

export type PriceTier = 'budget' | 'midrange' | 'premium' | 'luxury';

export interface Rating {
  orderId: string;        // unique — one rating per order
  buyerId: string;        // who gave the rating
  sellerId: string;       // who got rated
  stars: number;          // 1..5
  comment: string | null;
  createdAt: number;
}

export interface ResellListing {
  id: string;
  originalOrderId: string;
  sellerUserId: string;
  itemId: string;
  condition: 'new' | 'like_new' | 'good' | 'fair';
  price: number;
  images: string[];
  status: 'active' | 'sold' | 'expired' | 'held';
  createdAt: number;
  updatedAt: number;
}

export interface ResellPriceHistory {
  id: string;
  itemId: string;
  orderId: string;
  sellerUserId: string;
  price: number;
  condition: string;
  createdAt: number;
}

export interface ItemClassification {
  itemId: string;
  sellerId: string;
  primaryStyle: string;
  category: string;
  priceTier: PriceTier;
  condition: string;
  // Style confidences (0–1)
  outdoorConfidence: number;
  streetwearConfidence: number;
  luxuryConfidence: number;
  minimalConfidence: number;
  preppyConfidence: number;
  vintageConfidence: number;
  // Quality signals
  brandTierScore: number;  // 0–1, higher = more aspirational
  trendScore: number;      // 0–1
  classifiedAt: number;
  aiAssisted: boolean;
}

export type CoinFlipStatus =
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'cancelled'
  | 'expired'
  | 'flipped'
  | 'completed'
  | 'payment_failed';

export interface CoinFlipOffer {
  id: string;
  buyerId: string;
  sellerId: string;
  itemId: string;
  itemPrice: number;
  winAmount: number;   // itemPrice * 0.50
  lossAmount: number;  // itemPrice * 1.50
  status: CoinFlipStatus;
  flipResult: 'win' | 'loss' | null;
  stripePaymentIntentId: string | null;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;   // createdAt + 72h
}
