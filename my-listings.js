/**
 * Professional Listings Management Module
 * KentaiMIA - Dashboard Controller
 * STORE FEATURE: Added store info display
 */

const ListingManager = {
    listings: [],
    currentUser: null,
    storeInfo: null,
    analyticsDays: 7,
    analyticsRequestId: 0,
    analyticsListings: [],
    analyticsLoadedDays: null,
    analyticsUpdatedAt: null,
    analyticsProgress: '',
    analyticsManualRefresh: false,
    analyticsStatus: 'loading',
    
    async init() {
        window.firebaseApp.auth.onAuthStateChanged(async (user) => {
            if (!user) {
                console.warn("[Auth] No user session found, redirecting...");
                window.location.href = 'auth.html';
                return;
            }
            this.currentUser = user;
            console.log(`[Dashboard] Initializing for user: ${user.uid}`);
            
            // STORE FEATURE: Load store info (NEW)
            await this.loadStoreInfo();
            
            this.toggleLoader(true);
            await this.refreshData();
            this.toggleLoader(false);
        });
    },

    // STORE FEATURE: Load store information (NEW)
    async loadStoreInfo() {
        try {
            const userDoc = await window.firebaseApp.db.collection('users').doc(this.currentUser.uid).get();
            if (userDoc.exists) {
                const userData = userDoc.data();
                if (userData.storeCreated) {
                    this.storeInfo = userData;
                    console.log(`[Store] User has store: ${userData.storeName}`);
                } else {
                    console.log(`[Store] User does not have a store yet`);
                    this.storeInfo = null;
                }
            }
        } catch (e) {
            console.error('Error loading store info:', e);
        }
    },

    async refreshData() {
        try {
            // 1. Fetch products owned by the current user
            // We use a clean query to ensure maximum compatibility
            const listingsRef = window.firebaseApp.db.collection('listings');
            const snapshot = await listingsRef.where('ownerId', '==', this.currentUser.uid).get();
            
            console.log(`[Firestore] Found ${snapshot.size} products for this user.`);
            
            if (snapshot.empty) {
                this.listings = [];
                this.render();
                this.loadAnalytics();
                return;
            }

            // 2. Map data and prepare for display
            // STRICT FOR NEW PRODUCTS, BACKWARD-COMPATIBLE FOR EXISTING:
            let listings = snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data()
            })).filter(item => {
                // For NEW products (have isLive field): must be paid
                if ('isLive' in item) {
                    const paymentApproved = item.paymentStatus === 'successful' || item.paymentStatus === 'not-required' || item.paymentStatus === 'free' || item.paymentStatus === 'points';
                    return item.isLive === true && paymentApproved;
                }
                // For LEGACY products: show as usual
                return true;
            });
            
            // 3. Enrich with average ratings
            this.listings = await Promise.all(listings.map(async (item) => {
                try {
                    const reviewsSnapshot = await window.firebaseApp.db.collection('listings')
                        .doc(item.id).collection('reviews').get();
                    
                    if (!reviewsSnapshot.empty) {
                        const reviews = reviewsSnapshot.docs.map(doc => doc.data());
                        const avgRating = (reviews.reduce((sum, r) => sum + (r.rating || 0), 0) / reviews.length).toFixed(1);
                        return { ...item, avgRating, reviewCount: reviews.length };
                    }
                    return { ...item, avgRating: 0, reviewCount: 0 };
                } catch (e) {
                    return { ...item, avgRating: 0, reviewCount: 0 };
                }
            }));
            
            // 4. Fetch total UNREAD Q&A messages count (matching questions-replies.html logic)
            let totalUnreadMessages = 0;
            await Promise.all(this.listings.map(async (item) => {
                try {
                    const messagesSnapshot = await window.firebaseApp.db.collection('listings')
                        .doc(item.id).collection('messages').get();
                    if (!messagesSnapshot.empty) {
                        const messages = messagesSnapshot.docs.map(m => m.data());
                        const unread = messages.filter(m => !m.isRead).length;
                        totalUnreadMessages += unread;
                    }
                } catch (e) {
                    console.error("Error fetching message count for item:", item.id, e);
                }
            }));
            this.totalUnreadMessages = totalUnreadMessages;

            // 5. Sort by newest first
            this.listings.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

            this.render();
            this.loadAnalytics();
        } catch (error) {
            console.error("[Dashboard Error] Failed to refresh data:", error);
            this.showError("An error occurred while loading your products. Please refresh the page.");
        }
    },

    render() {
        const table = document.getElementById('listingsTable');
        const emptyState = document.getElementById('emptyState');
        const activeCount = document.getElementById('activeCount');
        const qaMessageCount = document.getElementById('qaMessageCount');
        
        if (!table) return;

        // STORE FEATURE: Display store info banner if user has a store (NEW)
        let storeInfoHtml = '';
        if (this.storeInfo && this.storeInfo.storeCreated) {
            storeInfoHtml = `
                <div style="padding: 16px 24px; background-color: #f0f9ff; border-bottom: 1px solid #e2e8f0; display: flex; justify-content: space-between; align-items: center;">
                    <div>
                        <p style="font-size: 12px; color: #64748b; font-weight: 700; text-transform: uppercase; margin-bottom: 4px;">Your Store</p>
                        <p style="font-size: 16px; color: #1e293b; font-weight: 700;">${this.storeInfo.storeName}</p>
                        <p style="font-size: 12px; color: #64748b; margin-top: 4px;">📦 ${this.storeInfo.totalProducts || 0} Products | 👥 ${this.storeInfo.followers || 0} Followers</p>
                    </div>
                    <div style="display: flex; gap: 8px;">
                        <button onclick="window.open('store-view.html?storeSlug=${encodeURIComponent(this.storeInfo.storeSlug)}', '_blank')" style="padding: 8px 16px; background-color: #3b82f6; color: white; border-radius: 6px; font-weight: 700; font-size: 12px; cursor: pointer; border: none;">View Store</button>
                        <button onclick="location.href='store-profile.html'" style="padding: 8px 16px; background-color: #10b981; color: white; border-radius: 6px; font-weight: 700; font-size: 12px; cursor: pointer; border: none;">Edit Store</button>
                    </div>
                </div>
            `;
        }

        // Update Counter
        if (activeCount) activeCount.textContent = this.listings.length;
        if (qaMessageCount) {
            const indicator = document.getElementById('qaIndicatorContainer');
            const notificationText = document.getElementById('qaNotificationText');
            const colorIndicatorEl = indicator ? indicator.querySelector('.color-indicator') : null;
            
            qaMessageCount.style.display = 'inline-flex';
            if (indicator) indicator.style.display = 'flex';
            
            qaMessageCount.textContent = this.totalUnreadMessages || 0;
            
            if (this.totalUnreadMessages > 0) {
                qaMessageCount.classList.remove('bg-slate-100', 'text-slate-500');
                qaMessageCount.classList.add('bg-red-500', 'text-white');
                
                // Show notification text and animate the circle
                if (notificationText) notificationText.classList.remove('hidden');
                if (colorIndicatorEl) colorIndicatorEl.classList.add('has-messages');
            } else {
                qaMessageCount.classList.add('bg-slate-100', 'text-slate-500');
                qaMessageCount.classList.remove('bg-red-500', 'text-white');
                
                // Hide notification text and stop animation when no unread messages
                if (notificationText) notificationText.classList.add('hidden');
                if (colorIndicatorEl) colorIndicatorEl.classList.remove('has-messages');
            }
            
            // Reset qaCleared flag if new unread messages arrive
            const isQACleared = localStorage.getItem('qaCleared') === 'true';
            if (this.totalUnreadMessages > 0 && isQACleared) {
                localStorage.removeItem('qaCleared');
            }
        }

        // Sync unread count to sessionStorage for cross-page consistency
        if (window.firebaseApp && window.firebaseApp.auth && window.firebaseApp.auth.currentUser) {
            sessionStorage.setItem('unreadMessageCount', this.totalUnreadMessages || 0);
        }

        // Handle Empty State
        if (this.listings.length === 0) {
            table.innerHTML = storeInfoHtml;
            emptyState?.classList.remove('hidden');
            return;
        }

        emptyState?.classList.add('hidden');
        
        // Generate Professional Table Rows
        const listingsHtml = this.listings.map(item => {
            const symbol = this.getCurrencySymbol(item.currency || item.currencyCode);
            const date = new Date(item.createdAt).toLocaleDateString('en-US', { 
                month: 'short', day: 'numeric', year: 'numeric' 
            });
            const price = (item.price || 0).toLocaleString();
            const avgRating = item.avgRating || 0;
            const ratingStars = '★'.repeat(Math.round(avgRating)) + '☆'.repeat(5 - Math.round(avgRating));

            return `
            <div class="grid grid-cols-12 px-3 sm:px-6 py-3 sm:py-4 items-center hover:bg-slate-50 transition-colors group border-b border-slate-100">
                <!-- Product Thumbnail & Info -->
                <div class="col-span-5 sm:col-span-4 flex items-center gap-2 sm:gap-4">
                    <div class="w-10 h-8 sm:w-12 sm:h-10 bg-slate-100 rounded overflow-hidden flex-shrink-0 border border-slate-200">
                        <img src="${item.imageUrl || 'https://via.placeholder.com/100'}" 
                             class="w-full h-full object-cover" 
                             onerror="this.src='https://via.placeholder.com/100?text=No+Image'">
                    </div>
                    <div class="min-w-0">
                        <h3 class="text-xs sm:text-sm font-bold text-slate-800 truncate hover:text-orange-600 cursor-pointer" 
                            onclick="location.href='item-detail.html?id=${item.id}'">
                            ${item.title}
                        </h3>
                        <p class="text-[8px] sm:text-[10px] text-slate-400 font-black uppercase tracking-widest truncate">${item.category || 'Uncategorized'}</p>
                    </div>
                </div>
                
                <!-- Rating Column -->
                <div class="col-span-2 text-center">
                    <div class="flex items-center justify-center gap-0.5">
                        <span class="text-xs sm:text-lg text-yellow-500 font-black">${ratingStars}</span>
                    </div>
                    <p class="text-[8px] sm:text-[9px] text-slate-400 font-bold">${avgRating > 0 ? avgRating : '-'}</p>
                </div>
                
                <!-- Date Posted Column (Hidden on mobile) -->
                <div class="col-span-2 text-center text-[8px] sm:text-[10px] font-bold text-slate-600 hidden sm:block">${date}</div>
                
                <!-- Financial Column -->
                <div class="col-span-2 sm:col-span-1 text-center text-[10px] sm:text-sm font-black text-slate-900">${symbol}${price}</div>

                <!-- Professional Action Bar -->
                <div class="col-span-3 flex justify-end gap-0.5 sm:gap-1 lg:opacity-0 group-hover:opacity-100 transition-opacity">
                    <button onclick="location.href='edit.html?id=${item.id}'" class="p-1 sm:p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition" title="Edit Product">
                        <svg class="w-3.5 h-3.5 sm:w-4 sm:h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
                    </button>
                    <button onclick="ListingManager.openDeleteConfirm('${item.id}')" class="p-1 sm:p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition" title="Delete Product">
                        <svg class="w-3.5 h-3.5 sm:w-4 sm:h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                    </button>
                    <button onclick="location.href='item-detail.html?id=${item.id}'" class="p-1 sm:p-2 text-slate-400 hover:text-orange-600 hover:bg-orange-50 rounded-lg transition" title="View Product Page">
                        <svg class="w-3.5 h-3.5 sm:w-4 sm:h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/></svg>
                    </button>
                </div>
            </div>`;
        }).join('');
        
        table.innerHTML = storeInfoHtml + listingsHtml;
    },

    getCurrencySymbol(code) {
        const symbols = {
            'USD': '$', 'EUR': '€', 'GBP': '£', 'NGN': '₦',
            'GHS': '₵', 'ZAR': 'R', 'KES': 'Sh', 'UGX': 'Sh',
            'EGP': 'E£', 'INR': '₹', 'JPY': '¥', 'CNY': '¥',
            'AED': 'د.إ', 'SAR': 'ر.س', 'PKR': 'Rs'
        };
        return symbols[code] || '₦';
    },

    toggleLoader(show) {
        const loader = document.getElementById('loadingState');
        if (loader) loader.classList.toggle('hidden', !show);
    },

    showError(msg) {
        alert(msg);
    },

    getAnalyticsCacheKey(days) {
        return `kentaiSellerAnalytics:${this.currentUser?.uid || 'unknown'}:${days}`;
    },

    readAnalyticsCache(days) {
        try {
            const value = sessionStorage.getItem(this.getAnalyticsCacheKey(days));
            return value ? JSON.parse(value) : null;
        } catch (error) {
            console.warn('[Analytics] Could not read saved snapshot:', error);
            return null;
        }
    },

    writeAnalyticsCache(days, listings, updatedAt) {
        try {
            sessionStorage.setItem(this.getAnalyticsCacheKey(days), JSON.stringify({ listings, updatedAt }));
        } catch (error) {
            console.warn('[Analytics] Could not save snapshot:', error);
        }
    },

    async loadAnalytics(days = this.analyticsDays, options = {}) {
        const selectedDays = Number(days) === 30 ? 30 : 7;
        this.analyticsDays = selectedDays;
        const requestId = ++this.analyticsRequestId;
        const saved = this.readAnalyticsCache(selectedDays);
        const currentSnapshot = this.analyticsLoadedDays === selectedDays ? this.analyticsListings : null;
        const snapshot = currentSnapshot || saved?.listings || [];
        this.analyticsListings = snapshot;
        this.analyticsLoadedDays = snapshot.length || currentSnapshot ? selectedDays : null;
        this.analyticsUpdatedAt = currentSnapshot ? this.analyticsUpdatedAt : (saved?.updatedAt || null);
        this.analyticsProgress = '';
        this.analyticsStatus = snapshot.length ? 'updating' : 'loading';
        if (options.manual) this.analyticsManualRefresh = true;
        this.renderAnalytics();

        const merged = new Map(snapshot.map(item => [item.id, item]));
        let completed = 0;
        let failed = 0;
        let lastRender = Date.now();
        try {
            // Metrics flushing is useful, but must not hold the dashboard hostage.
            if (window.pendingMetricsFlush) Promise.resolve(window.pendingMetricsFlush).catch(error => console.warn('[Analytics] Pending metric flush failed:', error));
            await Promise.all(this.listings.map(async item => {
                try {
                    const metrics = await window.firebaseApp.getListingImpressions(item.id, selectedDays);
                    if (requestId !== this.analyticsRequestId) return;
                    merged.set(item.id, { ...item, analytics: metrics });
                } catch (error) {
                    failed += 1;
                    console.warn('[Analytics] Could not load metrics for listing:', item.id, error);
                } finally {
                    completed += 1;
                    if (requestId === this.analyticsRequestId && (Date.now() - lastRender >= 120 || completed === this.listings.length)) {
                        this.analyticsListings = [...merged.values()];
                        this.analyticsLoadedDays = selectedDays;
                        this.analyticsProgress = `Loading activity for ${completed} of ${this.listings.length} listings…`;
                        this.analyticsStatus = 'updating';
                        this.renderAnalytics();
                        lastRender = Date.now();
                    }
                }
            }));
            if (requestId !== this.analyticsRequestId) return;
            this.analyticsListings = [...merged.values()];
            this.analyticsLoadedDays = selectedDays;
            this.analyticsProgress = '';
            if (failed === 0) {
                this.analyticsUpdatedAt = Date.now();
                this.writeAnalyticsCache(selectedDays, this.analyticsListings, this.analyticsUpdatedAt);
                this.analyticsStatus = 'ready';
            } else {
                this.analyticsStatus = this.analyticsListings.length ? 'partial' : 'error';
            }
        } catch (error) {
            console.error('[Analytics] Failed to load seller metrics:', error);
            if (requestId !== this.analyticsRequestId) return;
            this.analyticsStatus = this.analyticsListings.length ? 'partial' : 'error';
        } finally {
            if (requestId === this.analyticsRequestId) {
                this.analyticsManualRefresh = false;
                this.renderAnalytics();
            }
        }
    },

    renderAnalytics() {
        const status = document.getElementById('analyticsStatus');
        const viewsEl = document.getElementById('analyticsViews');
        const clicksEl = document.getElementById('analyticsClicks');
        const ctrEl = document.getElementById('analyticsCtr');
        const chart = document.getElementById('analyticsChart');
        const topListings = document.getElementById('analyticsTopListings');
        const rangeSelect = document.getElementById('analyticsRange');
        const refreshButton = document.getElementById('analyticsRefreshButton');
        if (!status || !chart || !topListings) return;

        if (rangeSelect) rangeSelect.value = String(this.analyticsDays);
        if (refreshButton) {
            refreshButton.disabled = this.analyticsManualRefresh;
            refreshButton.textContent = this.analyticsManualRefresh ? 'Refreshing…' : 'Refresh';
        }
        if (this.analyticsStatus === 'loading' && !this.analyticsListings.length) {
            status.textContent = 'Loading listing analytics…';
            return;
        }
        if (this.analyticsStatus === 'error' && !this.analyticsListings.length) {
            status.textContent = 'Analytics could not be loaded. Check your connection and try again.';
            return;
        }

        const totalViews = this.analyticsListings.reduce((sum, item) => sum + Number(item.analytics?.impressions || 0), 0);
        const totalClicks = this.analyticsListings.reduce((sum, item) => sum + Number(item.analytics?.clicks || 0), 0);
        const clickRate = totalViews > 0 ? (totalClicks / totalViews) * 100 : 0;
        if (viewsEl) viewsEl.textContent = Math.round(totalViews).toLocaleString();
        if (clicksEl) clicksEl.textContent = Math.round(totalClicks).toLocaleString();
        if (ctrEl) ctrEl.textContent = `${clickRate.toFixed(1)}%`;

        const dailyTotals = {};
        const today = new Date();
        for (let offset = this.analyticsDays - 1; offset >= 0; offset--) {
            const day = new Date(today);
            day.setUTCDate(day.getUTCDate() - offset);
            const key = day.toISOString().slice(0, 10);
            dailyTotals[key] = { views: 0, clicks: 0, date: day };
        }
        this.analyticsListings.forEach(item => {
            Object.entries(item.analytics?.daily || {}).forEach(([key, metric]) => {
                if (!dailyTotals[key]) return;
                dailyTotals[key].views += Number(metric.impressions || 0);
                dailyTotals[key].clicks += Number(metric.clicks || 0);
            });
        });

        const daily = Object.entries(dailyTotals);
        const width = 760;
        const height = 220;
        const left = 44;
        const right = 16;
        const top = 16;
        const bottom = 38;
        const plotWidth = width - left - right;
        const plotHeight = height - top - bottom;
        const maxValue = Math.max(1, ...daily.flatMap(([, metric]) => [metric.views, metric.clicks]));
        const xAt = index => left + (daily.length <= 1 ? plotWidth / 2 : (index / (daily.length - 1)) * plotWidth);
        const yAt = value => top + plotHeight - (Number(value || 0) / maxValue) * plotHeight;
        const viewPoints = daily.map(([, metric], index) => `${xAt(index)},${yAt(metric.views)}`).join(' ');
        const clickPoints = daily.map(([, metric], index) => `${xAt(index)},${yAt(metric.clicks)}`).join(' ');
        const tickCount = Math.min(7, daily.length);
        const tickIndexes = [...new Set(Array.from({ length: tickCount }, (_, index) => Math.round(index * (daily.length - 1) / Math.max(1, tickCount - 1))))];
        const grid = [0, 0.5, 1].map(ratio => {
            const y = top + plotHeight * ratio;
            const value = Math.round(maxValue * (1 - ratio));
            return `<line x1="${left}" y1="${y}" x2="${width - right}" y2="${y}" stroke="#e2e8f0" stroke-dasharray="3 4"/><text x="${left - 8}" y="${y + 4}" text-anchor="end" font-size="10" fill="#94a3b8">${value.toLocaleString()}</text>`;
        }).join('');
        const labels = tickIndexes.map(index => {
            const metric = daily[index][1];
            const label = metric.date.toLocaleDateString(undefined, this.analyticsDays === 7
                ? { weekday: 'short', timeZone: 'UTC' }
                : { month: 'short', day: 'numeric', timeZone: 'UTC' });
            return `<text x="${xAt(index)}" y="${height - 10}" text-anchor="middle" font-size="10" fill="#64748b">${label}</text>`;
        }).join('');
        const viewDots = daily.map(([key, metric], index) => `<circle cx="${xAt(index)}" cy="${yAt(metric.views)}" r="3" fill="#f97316"><title>${key}: ${Math.round(metric.views)} views</title></circle>`).join('');
        const clickDots = daily.map(([key, metric], index) => `<circle cx="${xAt(index)}" cy="${yAt(metric.clicks)}" r="3" fill="#3b82f6"><title>${key}: ${Math.round(metric.clicks)} clicks</title></circle>`).join('');
        chart.innerHTML = `<svg viewBox="0 0 ${width} ${height}" class="h-52 w-full" role="img" aria-label="Daily views and clicks trend over the last ${this.analyticsDays} days">${grid}<polyline points="${viewPoints}" fill="none" stroke="#f97316" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><polyline points="${clickPoints}" fill="none" stroke="#3b82f6" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${viewDots}${clickDots}${labels}</svg>`;

        const ranked = [...this.analyticsListings].sort((a, b) => {
            const clickDifference = Number(b.analytics?.clicks || 0) - Number(a.analytics?.clicks || 0);
            return clickDifference || Number(b.analytics?.impressions || 0) - Number(a.analytics?.impressions || 0);
        }).slice(0, 5);
        topListings.innerHTML = ranked.length
            ? ranked.map((item, index) => `<a href="item-detail.html?id=${encodeURIComponent(item.id)}" class="flex items-center justify-between gap-3 rounded-lg px-2 py-2 transition hover:bg-slate-50">
                <span class="flex min-w-0 items-center gap-2">
                  <span class="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-orange-50 text-[10px] font-black text-orange-700">${index + 1}</span>
                  <span class="truncate text-xs font-bold text-slate-700">${this.escapeHtml(item.title || 'Untitled listing')}</span>
                </span>
                <span class="flex-shrink-0 text-right text-[10px] font-semibold text-slate-500">${Math.round(Number(item.analytics?.clicks || 0)).toLocaleString()} clicks<br>${Math.round(Number(item.analytics?.impressions || 0)).toLocaleString()} views</span>
              </a>`).join('')
            : '<p class="rounded-lg bg-slate-50 px-3 py-4 text-xs text-slate-500">Your listings will appear here once they receive activity.</p>';

        const hasActivity = totalViews > 0 || totalClicks > 0;
        const updated = this.analyticsUpdatedAt ? ` Updated ${new Date(this.analyticsUpdatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` : '';
        if (this.analyticsStatus === 'updating') {
            status.textContent = `${this.analyticsProgress || `Showing saved results while updating the last ${this.analyticsDays} days…`}${updated}`;
        } else if (this.analyticsStatus === 'partial') {
            status.textContent = `Some listing metrics could not be loaded. Showing available results; tap Refresh to try again.${updated}`;
        } else {
            status.textContent = (hasActivity
                ? `Showing the last ${this.analyticsDays} days. Views are estimates; clicks count listing opens.`
                : `No activity recorded in the last ${this.analyticsDays} days yet.`) + updated;
        }
    },

    escapeHtml(value) {
        return String(value).replace(/[&<>"']/g, character => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[character]));
    },

    setAnalyticsRange(days) {
        this.loadAnalytics(days);
    },

    refreshAnalytics() {
        if (this.analyticsManualRefresh) return;
        return this.loadAnalytics(this.analyticsDays, { manual: true });
    },

    openDeleteConfirm(listingId) {
        this.listingToDelete = listingId;
        const modal = document.getElementById('deleteModal');
        if (modal) modal.classList.remove('hidden');
    },

    cancelDelete() {
        this.listingToDelete = null;
        const modal = document.getElementById('deleteModal');
        if (modal) modal.classList.add('hidden');
    },

    async confirmDelete() {
        if (!this.listingToDelete) return;
        try {
            await window.firebaseApp.db.collection('listings').doc(this.listingToDelete).delete();
            this.cancelDelete();
            await this.refreshData();
        } catch (error) {
            console.error("[Delete Error]", error);
            this.showError("Could not delete product. Please try again.");
        }
    }
};

// Global Exposure for HTML compatibility
window.renderListings = () => ListingManager.refreshData();
window.openDeleteConfirm = (id) => ListingManager.openDeleteConfirm(id);
window.cancelDelete = () => ListingManager.cancelDelete();
window.confirmDelete = () => ListingManager.confirmDelete();
window.setSellerAnalyticsRange = (days) => ListingManager.setAnalyticsRange(days);
window.refreshSellerAnalytics = () => ListingManager.refreshAnalytics();

// Initialize on Load
window.addEventListener('load', () => ListingManager.init());
