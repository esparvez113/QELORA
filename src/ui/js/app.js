/**
 * QELORA — Clean, Fast, Self-Contained Music Client (macOS & Android)
 */

// =============================================================================
// Application State & Global Track Registry
// =============================================================================
const trackRegistry = new Map(); // id -> Track object

const DEFAULT_FIGMA_ART = [
  'assets/figma/art-blue-hour.png',
  'assets/figma/art-soft-focus.png',
  'assets/figma/art-night-drive.png',
  'assets/figma/art-slow-mornings.png',
  'assets/figma/art-open-skies.png'
];

const DEFAULT_RECENT_SEARCHES = ['Indie folk', 'Lo-fi chill', 'Chill'];

const state = {
  currentTrack: null,
  currentSourceLabel: 'FROM YOUR DAILY MIX',
  currentPlaybackSource: 'hls-stream',
  isPlaying: false,
  isBuffering: false,
  theme: 'light',
  themePreference: 'system',
  accentColor: '#28cd41',
  ambientLightEnabled: true,
  queue: [],
  queueIndex: -1,
  history: [],
  likedSongs: [],
  downloadedSongs: [],
  followedArtists: [],
  downloadingTracks: new Map(), // id -> Track
  dislikedSongs: [],
  recentSearches: [...DEFAULT_RECENT_SEARCHES],
  autoDownloadLiked: true,
  currentBitrate: 'auto',
  activeStreamQuality: 'low',
  lastAmbientColor: null,
  shuffleMode: 'off', // 'off' | 'shuffle' | 'smart'
  repeatMode: 'off',  // 'off' | 'all' | 'one'
  volume: 0.8,
  isMuted: false,
  previousVolume: 0.8,
  activeView: 'home', // 'home' | 'search' | 'shorts' | 'artists' | 'favourites' | 'downloads' | 'effects' | 'artist' | 'now-playing' | 'settings'
  lastNonNowPlayingView: 'home',
  artistReturnView: 'artists',
  activeArtist: {
    name: '',
    tracks: [],
    likedByArtist: []
  },
  homeAllTracks: [],
  activeMood: 'made_for_you',
  searchResults: [],
  lastSearchQuery: '',
  queueVibeLabel: '',
  lyricsOpen: false,
  lyrics: {
    trackId: null,
    found: false,
    synced: false,
    lines: [],
    plain: null
  },
  shorts: {
    items: [],
    index: 0,
    muted: false,
    loaded: false,
    autoScroll: true,
    page: 0,
    loadingMore: false,
    customQuery: ''
  },
  libraryTab: 'liked', // 'liked' | 'downloads'
  audioDevices: [],
  remoteTarget: null // { mode: 'lan'|'ble', deviceName, baseUrl, token, bleAddress }
};

// =============================================================================
// DOM Elements
// =============================================================================
let audio = document.getElementById('audioEngine');
let standbyAudio = document.createElement('audio');
standbyAudio.preload = 'auto';
let hqUpgradeTimer = null;
let hqUpgradeInFlight = false;
let stallWatchdogTimer = null;
const appShell = document.getElementById('appShell');
const mainStage = document.getElementById('mainStage');
const mainAmbientBackdrop = document.getElementById('mainAmbientBackdrop');

// Titlebar Controls & Top Glassy Search Bar
const topSearchInput = document.getElementById('topSearchInput');
const clearTopSearchBtn = document.getElementById('clearTopSearchBtn');
const themeToggleBtn = document.getElementById('themeToggleBtn');
const themeMoonIcon = document.getElementById('themeMoonIcon');
const themeSunIcon = document.getElementById('themeSunIcon');

// Merged Library (Heart) Sub-Tabs
const libraryTabLiked = document.getElementById('libraryTabLiked');
const libraryTabDownloads = document.getElementById('libraryTabDownloads');
const libraryLikedPane = document.getElementById('libraryLikedPane');
const libraryDownloadsPane = document.getElementById('libraryDownloadsPane');

// Views
const views = {
  home: document.getElementById('homeView'),
  search: document.getElementById('searchView'),
  shorts: document.getElementById('shortsView'),
  artists: document.getElementById('artistsView'),
  favourites: document.getElementById('favouritesView'),
  effects: document.getElementById('effectsView'),
  artist: document.getElementById('artistView'),
  'now-playing': document.getElementById('nowPlayingView'),
  settings: document.getElementById('settingsView')
};

// Icon-Only Navigation Rail & Bouncy Spring Pill
const liquidGlassDock = document.getElementById('liquidGlassDock');
const dockGlassPill = document.getElementById('dockGlassPill');
const dockTabs = document.querySelectorAll('.dock-tab');
const effectsLiveDot = document.getElementById('effectsLiveDot');

// Followed Artists Library Elements
const shuffleFollowedArtistsBtn = document.getElementById('shuffleFollowedArtistsBtn');
const followArtistInput = document.getElementById('followArtistInput');
const addFollowArtistBtn = document.getElementById('addFollowArtistBtn');
const followedArtistsGrid = document.getElementById('followedArtistsGrid');
const artistFollowBtn = document.getElementById('artistFollowBtn');

// Short Songs Vertical Video Elements (Dual-Video Zero-Gap Swap Deck)
const shortsSearchInput = document.getElementById('shortsSearchInput');
const shortsSearchGoBtn = document.getElementById('shortsSearchGoBtn');
const refreshShortsBtn = document.getElementById('refreshShortsBtn');
const shortsPlayerFrame = document.getElementById('shortsPlayerFrame');
let shortVideoEl = document.getElementById('shortVideoEl');
let standbyShortVideoEl = document.getElementById('shortPreloadVideoEl');
const shortPosterImg = document.getElementById('shortPosterImg');
const shortTapIndicator = document.getElementById('shortTapIndicator');
const shortLoadingBadge = document.getElementById('shortLoadingBadge');
const shortLikeBtn = document.getElementById('shortLikeBtn');
const shortMuteBtn = document.getElementById('shortMuteBtn');
const shortSoundOnIcon = document.getElementById('shortSoundOnIcon');
const shortSoundOffIcon = document.getElementById('shortSoundOffIcon');
const shortAutoScrollBtn = document.getElementById('shortAutoScrollBtn');
const shortAutoScrollLabel = document.getElementById('shortAutoScrollLabel');
const shortFullSongBtn = document.getElementById('shortFullSongBtn');
const shortArtistBtn = document.getElementById('shortArtistBtn');
const shortMetaTitle = document.getElementById('shortMetaTitle');
const shortMetaArtist = document.getElementById('shortMetaArtist');
const shortViewsBadge = document.getElementById('shortViewsBadge');
const shortProgressFill = document.getElementById('shortProgressFill');
const shortPrevBtn = document.getElementById('shortPrevBtn');
const shortNextBtn = document.getElementById('shortNextBtn');
const shortsCounter = document.getElementById('shortsCounter');

// Lyrics Drawer & Audio Output Picker & QELORA Connect Elements
const playerLyricsBtn = document.getElementById('playerLyricsBtn');
const topLyricsBtn = document.getElementById('topLyricsBtn');
const lyricsDrawer = document.getElementById('lyricsDrawer');
const closeLyricsDrawerBtn = document.getElementById('closeLyricsDrawerBtn');
const drawerLyricsTrack = document.getElementById('drawerLyricsTrack');
const drawerLyricsStatus = document.getElementById('drawerLyricsStatus');
const drawerLyricsBody = document.getElementById('drawerLyricsBody');

const audioOutputBtn = document.getElementById('audioOutputBtn');
const topAudioOutputBtn = document.getElementById('topAudioOutputBtn');
const audioOutputPopover = document.getElementById('audioOutputPopover');
const audioOutputList = document.getElementById('audioOutputList');
const refreshAudioDevicesBtn = document.getElementById('refreshAudioDevicesBtn');

const connectDevicesBtn = document.getElementById('connectDevicesBtn');
const topConnectBtn = document.getElementById('topConnectBtn');
const settingsOpenConnectBtn = document.getElementById('settingsOpenConnectBtn');
const connectActiveDot = document.getElementById('connectActiveDot');
const connectModalBackdrop = document.getElementById('connectModalBackdrop');
const closeConnectModalBtn = document.getElementById('closeConnectModalBtn');
const connectBleStatusText = document.getElementById('connectBleStatusText');
const connectTabHost = document.getElementById('connectTabHost');
const connectTabRemote = document.getElementById('connectTabRemote');
const connectHostPane = document.getElementById('connectHostPane');
const connectRemotePane = document.getElementById('connectRemotePane');
const connectQrBox = document.getElementById('connectQrBox');
const connectPairCode = document.getElementById('connectPairCode');
const connectLanUrl = document.getElementById('connectLanUrl');
const copyRemoteUrlBtn = document.getElementById('copyRemoteUrlBtn');
const connectScanBtn = document.getElementById('connectScanBtn');
const nearbyDevicesList = document.getElementById('nearbyDevicesList');
const remoteHostInput = document.getElementById('remoteHostInput');
const remoteCodeInput = document.getElementById('remoteCodeInput');
const manualConnectBtn = document.getElementById('manualConnectBtn');
const remoteActiveBanner = document.getElementById('remoteActiveBanner');
const remoteBannerText = document.getElementById('remoteBannerText');
const disconnectRemoteBannerBtn = document.getElementById('disconnectRemoteBannerBtn');

// Effects View Elements
const effectsMasterRange = document.getElementById('effectsMasterRange');
const effectsStopAllBtn = document.getElementById('effectsStopAllBtn');
const effectsPresetsRow = document.getElementById('effectsPresetsRow');
const effectsCardsGrid = document.getElementById('effectsCardsGrid');
const npEffectsShortcutBtn = document.getElementById('npEffectsShortcutBtn');

// Artist View Elements
const artistBackBtn = document.getElementById('artistBackBtn');
const artistBackLabel = document.getElementById('artistBackLabel');
const artistHeroAvatar = document.getElementById('artistHeroAvatar');
const artistHeroName = document.getElementById('artistHeroName');
const artistHeroStats = document.getElementById('artistHeroStats');
const artistPlayAllBtn = document.getElementById('artistPlayAllBtn');
const artistShuffleBtn = document.getElementById('artistShuffleBtn');
const artistLikedSection = document.getElementById('artistLikedSection');
const artistLikedHeading = document.getElementById('artistLikedHeading');
const artistLikedGrid = document.getElementById('artistLikedGrid');
const artistSongsHeading = document.getElementById('artistSongsHeading');
const artistTracksList = document.getElementById('artistTracksList');

// Home View
const dailyMixHero = document.getElementById('dailyMixHero');
const dailyMixHeroBg = document.getElementById('dailyMixHeroBg');
const dailyMixEyebrow = document.getElementById('dailyMixEyebrow');
const dailyMixHeadline = document.getElementById('dailyMixHeadline');
const dailyMixSubcopy = document.getElementById('dailyMixSubcopy');
const dailyMixBadgeSub = document.getElementById('dailyMixBadgeSub');
const playDailyMixBtn = document.getElementById('playDailyMixBtn');
const dailyMixMeta = document.getElementById('dailyMixMeta');
const madeForYouSubtitle = document.getElementById('madeForYouSubtitle');
const refreshHomeRecsBtn = document.getElementById('refreshHomeRecsBtn');
const exploreMusicLink = document.getElementById('exploreMusicLink');
const madeForYouGrid = document.getElementById('madeForYouGrid');
const homeRecentGrid = document.getElementById('homeRecentGrid');
const pickUpCaption = document.getElementById('pickUpCaption');
const moodFilterBar = document.getElementById('moodFilterBar');
const homeExtraShelves = document.getElementById('homeExtraShelves');

// Search View
const globalSearchInput = document.getElementById('globalSearchInput');
const searchClearBtn = document.getElementById('searchClearBtn');
const searchMicBtn = document.getElementById('searchMicBtn');
const searchDefaultState = document.getElementById('searchDefaultState');
const recentSearchPills = document.getElementById('recentSearchPills');
const moodCardsGrid = document.getElementById('moodCardsGrid');
const searchRecentGrid = document.getElementById('searchRecentGrid');
const searchResultsContainer = document.getElementById('searchResultsContainer');
const searchResultsHeaderTitle = document.getElementById('searchResultsHeaderTitle');
const closeSearchResultsBtn = document.getElementById('closeSearchResultsBtn');
const searchResultsList = document.getElementById('searchResultsList');

// Favourites View
const playFavouritesBtn = document.getElementById('playFavouritesBtn');
const smartShuffleLikedBtn = document.getElementById('smartShuffleLikedBtn');
const favouritesStatLabel = document.getElementById('favouritesStatLabel');
const favouritesList = document.getElementById('favouritesList');

// Downloads View
const playDownloadsBtn = document.getElementById('playDownloadsBtn');
const downloadsOfflineLabel = document.getElementById('downloadsOfflineLabel');
const downloadsList = document.getElementById('downloadsList');

// Now Playing View
const npCoverArt = document.getElementById('npCoverArt');
const npSourceEyebrow = document.getElementById('npSourceEyebrow');
const npTitle = document.getElementById('npTitle');
const npArtist = document.getElementById('npArtist');
const npQualityMeta = document.getElementById('npQualityMeta');
const npLikeBtn = document.getElementById('npLikeBtn');
const npHeartImg = document.getElementById('npHeartImg');
const npHeartFilled = document.getElementById('npHeartFilled');
const npPrevBtn = document.getElementById('npPrevBtn');
const npPlayPauseBtn = document.getElementById('npPlayPauseBtn');
const npPlayIcon = document.getElementById('npPlayIcon');
const npPauseIcon = document.getElementById('npPauseIcon');
const npNextBtn = document.getElementById('npNextBtn');
const npDownloadBtn = document.getElementById('npDownloadBtn');
const npDownloadImg = document.getElementById('npDownloadImg');
const npDownloadDone = document.getElementById('npDownloadDone');
const npProgressSliderWrapper = document.getElementById('npProgressSliderWrapper');
const npProgressBuffer = document.getElementById('npProgressBuffer');
const npProgressFill = document.getElementById('npProgressFill');
const npProgressThumb = document.getElementById('npProgressThumb');
const npCurrentTime = document.getElementById('npCurrentTime');
const npTotalTime = document.getElementById('npTotalTime');
const npUpNextCard = document.getElementById('npUpNextCard');
const npUpNextArt = document.getElementById('npUpNextArt');
const npUpNextTitle = document.getElementById('npUpNextTitle');
const npUpNextArtist = document.getElementById('npUpNextArtist');
const npUpNextPlayBtn = document.getElementById('npUpNextPlayBtn');
const npLyricsToggleBtn = document.getElementById('npLyricsToggleBtn');
const npQueueBtn = document.getElementById('npQueueBtn');
const npControlsPanel = document.getElementById('npControlsPanel');
const npLyricsPanel = document.getElementById('npLyricsPanel');
const closeNpLyricsBtn = document.getElementById('closeNpLyricsBtn');
const lyricsLoadingMsg = document.getElementById('lyricsLoadingMsg');
const lyricsLinesContainer = document.getElementById('lyricsLinesContainer');

// Floating Mini-Player Bar
const playerGlassTint = document.getElementById('playerGlassTint');
const playerCoverArt = document.getElementById('playerCoverArt');
const playerCoverImg = document.getElementById('playerCoverImg');
const playerTitle = document.getElementById('playerTitle');
const playerArtist = document.getElementById('playerArtist');
const playerLikeBtn = document.getElementById('playerLikeBtn');
const playerHeartImg = document.getElementById('playerHeartImg');
const playerHeartFilled = document.getElementById('playerHeartFilled');
const playerDownloadBtn = document.getElementById('playerDownloadBtn');
const downloadIdleIcon = document.getElementById('downloadIdleIcon');
const downloadDoneIcon = document.getElementById('downloadDoneIcon');

const shuffleBtn = document.getElementById('shuffleBtn');
const smartShuffleBadge = document.getElementById('smartShuffleBadge');
const prevTrackBtn = document.getElementById('prevTrackBtn');
const mainPlayPauseBtn = document.getElementById('mainPlayPauseBtn');
const nextTrackBtn = document.getElementById('nextTrackBtn');
const repeatBtn = document.getElementById('repeatBtn');
const repeatOneBadge = document.getElementById('repeatOneBadge');

const currentTimeLabel = document.getElementById('currentTimeLabel');
const totalTimeLabel = document.getElementById('totalTimeLabel');
const progressSliderWrapper = document.getElementById('progressSliderWrapper');
const progressBuffer = document.getElementById('progressBuffer');
const progressFill = document.getElementById('progressFill');
const progressThumb = document.getElementById('progressThumb');

const toggleQueueBtn = document.getElementById('toggleQueueBtn');
const volumeMuteBtn = document.getElementById('volumeMuteBtn');
const volumeHighIcon = document.getElementById('volumeHighIcon');
const volumeMutedIcon = document.getElementById('volumeMutedIcon');
const volumeSliderWrapper = document.getElementById('volumeSliderWrapper');
const volumeFill = document.getElementById('volumeFill');
const volumeThumb = document.getElementById('volumeThumb');
const openNowPlayingBtn = document.getElementById('openNowPlayingBtn');

// Queue Drawer
const queueDrawer = document.getElementById('queueDrawer');
const closeQueueBtn = document.getElementById('closeQueueBtn');
const clearQueueBtn = document.getElementById('clearQueueBtn');
const queueNowPlayingCover = document.getElementById('queueNowPlayingCover');
const queueNowPlayingTitle = document.getElementById('queueNowPlayingTitle');
const queueNowPlayingArtist = document.getElementById('queueNowPlayingArtist');
const queueNextUpLabel = document.getElementById('queueNextUpLabel');
const queueList = document.getElementById('queueList');

// Settings View Controls
const themeSelect = document.getElementById('themeSelect');
const ambientLightCheckbox = document.getElementById('ambientLightCheckbox');
const accentSwatches = document.getElementById('accentSwatches');
const audioBitrateSelect = document.getElementById('audioBitrateSelect');
const autoDownloadLikedCheckbox = document.getElementById('autoDownloadLikedCheckbox');
const settingDownloadsCount = document.getElementById('settingDownloadsCount');
const settingCacheSize = document.getElementById('settingCacheSize');
const clearCacheBtnAction = document.getElementById('clearCacheBtnAction');
const dislikedSongsList = document.getElementById('dislikedSongsList');
const ytChannelName = document.getElementById('ytChannelName');
const ytChannelHandle = document.getElementById('ytChannelHandle');
const ytUserAvatarImg = document.getElementById('ytUserAvatarImg');
const ytDefaultAvatarSvg = document.getElementById('ytDefaultAvatarSvg');
const ytDisconnectBtn = document.getElementById('ytDisconnectBtn');
const ytConnectSection = document.getElementById('ytConnectSection');
const ytHandleInput = document.getElementById('ytHandleInput');
const ytConnectBtn = document.getElementById('ytConnectBtn');
const favArtistsInput = document.getElementById('favArtistsInput');
const savePreferencesBtn = document.getElementById('savePreferencesBtn');

// Toast
const toastNotification = document.getElementById('toastNotification');
const toastMessage = document.getElementById('toastMessage');
const toastUndoBtn = document.getElementById('toastUndoBtn');

// =============================================================================
// Utilities
// =============================================================================
function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDuration(sec) {
  if (!sec || !Number.isFinite(sec) || sec < 0) return '0:00';
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  }
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function formatTotalRuntime(tracks) {
  const totalSec = (tracks || []).reduce((acc, t) => acc + (Number(t.duration) || 0), 0);
  if (totalSec <= 0) return '';
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.max(1, Math.round((totalSec % 3600) / 60));
  if (hours > 0) return `${hours} hr ${mins} min`;
  return `${mins} min`;
}

function formatAddedRelative(timestamp) {
  if (!timestamp) return 'Recently added';
  const diffMs = Date.now() - timestamp;
  const diffDays = Math.floor(diffMs / 86400000);
  if (diffDays <= 0) return 'Recently added';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays} days ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function getSafeThumb(track, fallbackIdx = 0) {
  if (track && track.thumbnail) return track.thumbnail;
  return DEFAULT_FIGMA_ART[fallbackIdx % DEFAULT_FIGMA_ART.length];
}

function isYtLetterboxUrl(url) {
  return typeof url === 'string' && /(i\.ytimg\.com|img\.youtube\.com|\/api\/thumbnail)/.test(url);
}

function setArtworkImage(imgEl, url) {
  if (!imgEl) return;
  imgEl.src = url;
  imgEl.classList.toggle('yt-crop-thumb', isYtLetterboxUrl(url));
}

function formatTrackDurationCell(track) {
  if (track && typeof track.duration === 'number' && track.duration > 0) {
    return formatDuration(track.duration);
  }
  if (track && track.durationStr && track.durationStr !== '0:00') {
    return track.durationStr;
  }
  return '—';
}

function showToast(msg, onUndo = null) {
  if (!toastNotification || !toastMessage) return;
  toastMessage.textContent = msg;

  if (toastUndoBtn) {
    if (onUndo) {
      toastUndoBtn.style.display = 'inline-block';
      toastUndoBtn.onclick = () => {
        onUndo();
        toastNotification.classList.remove('show');
      };
    } else {
      toastUndoBtn.style.display = 'none';
      toastUndoBtn.onclick = null;
    }
  }

  toastNotification.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toastNotification.classList.remove('show');
  }, 3000);
}

function registerTrack(track) {
  if (!track || !track.id) return track;
  trackRegistry.set(track.id, track);
  return track;
}

function registerTracks(tracks) {
  if (Array.isArray(tracks)) tracks.forEach(registerTrack);
  return tracks;
}

function getQualityDisplayLabel() {
  if (state.currentPlaybackSource === 'offline-download') return 'Offline Audio';
  if (state.currentPlaybackSource === 'disk-cache') return 'Cached Audio';
  if (state.currentPlaybackSource === 'hq-upgraded' || state.currentPlaybackSource === 'hq-cached') {
    const q = state.activeStreamQuality || '192k';
    if (q === '320k') return 'Ultra 320k';
    if (q === '128k') return 'Standard 128k';
    return 'High 192k';
  }
  if (state.currentPlaybackSource === 'hls-fast-start') return 'Fast Start → HQ';
  if (state.currentPlaybackSource === 'direct-stream') {
    return state.currentBitrate === 'low' ? 'Fast Start AAC' : 'High Quality AAC';
  }
  const map = {
    auto: 'Adaptive HQ',
    low: 'Data Saver 64k',
    '128k': 'Standard 128k',
    '192k': 'High 192k',
    '320k': 'Studio 320k'
  };
  return map[state.currentBitrate] || 'Adaptive HQ';
}

function isAndroidRuntime() {
  return typeof window.AndroidBridge !== 'undefined' && window.AndroidBridge !== null;
}

function syncNativePlaybackNotification() {
  try {
    if (isAndroidRuntime() && typeof window.AndroidBridge.updatePlayback === 'function') {
      const t = state.currentTrack;
      window.AndroidBridge.updatePlayback(
        t ? String(t.title || 'QELORA') : 'QELORA',
        t ? String(t.artist || '') : '',
        Boolean(state.isPlaying),
        t ? String(getSafeThumb(t, 0)) : ''
      );
    }
  } catch (e) {}
}

// =============================================================================
// Theme, Accent Color & Ambient Light
// =============================================================================
function getSystemEffectiveTheme() {
  try {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch (e) {
    return 'light';
  }
}

function notifyNativeAppIconTheme(effectiveTheme) {
  try {
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.spotytubeTheme) {
      window.webkit.messageHandlers.spotytubeTheme.postMessage(effectiveTheme);
    }
  } catch (e) {}
  try {
    if (isAndroidRuntime() && typeof window.AndroidBridge.setTheme === 'function') {
      window.AndroidBridge.setTheme(effectiveTheme);
    }
  } catch (e) {}
}

function applyTheme(preference, persist = true) {
  const pref = ['system', 'light', 'dark'].includes(preference) ? preference : 'system';
  state.themePreference = pref;
  const normalized = pref === 'system' ? getSystemEffectiveTheme() : pref;
  state.theme = normalized;
  document.documentElement.setAttribute('data-theme', normalized);

  if (themeMoonIcon) themeMoonIcon.style.display = normalized === 'light' ? 'block' : 'none';
  if (themeSunIcon) themeSunIcon.style.display = normalized === 'dark' ? 'block' : 'none';
  if (themeSelect) themeSelect.value = pref;
  document.querySelectorAll('#themeSegmented .theme-seg-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.themeVal === pref);
  });

  // Immediately update macOS Dock Apple Music icon (White in Light Mode, Dark in Dark Mode)
  notifyNativeAppIconTheme(normalized);

  if (state.lastAmbientColor) {
    applyAmbientColorToUI(state.lastAmbientColor);
  }

  if (persist) {
    try { localStorage.setItem('spotytube_theme', pref); } catch (e) {}
    fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: pref })
    }).catch(() => {});
  }
}

function toggleTheme() {
  applyTheme(state.theme === 'light' ? 'dark' : 'light', true);
  showToast(`Switched to ${state.theme === 'dark' ? 'Dark' : 'Light'} Mode`);
}

// React live when macOS System Settings switches Light <-> Dark Mode
window.onMacSystemAppearanceChanged = function(systemMode) {
  if (state.themePreference === 'system') {
    const resolved = systemMode === 'dark' ? 'dark' : 'light';
    state.theme = resolved;
    document.documentElement.setAttribute('data-theme', resolved);
    if (themeMoonIcon) themeMoonIcon.style.display = resolved === 'light' ? 'block' : 'none';
    if (themeSunIcon) themeSunIcon.style.display = resolved === 'dark' ? 'block' : 'none';
    notifyNativeAppIconTheme(resolved);
    if (state.lastAmbientColor) applyAmbientColorToUI(state.lastAmbientColor);
  }
};

try {
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  if (mq && mq.addEventListener) {
    mq.addEventListener('change', (ev) => {
      window.onMacSystemAppearanceChanged(ev.matches ? 'dark' : 'light');
    });
  }
} catch (e) {}

function applyAccentColor(hex, persist = true) {
  if (!hex) return;
  state.accentColor = hex;
  document.documentElement.style.setProperty('--accent-green', hex);
  // Keep readable button label text: dark on bright green/amber, white on blue/violet/red
  const needsLightText = ['#007aff', '#af52de', '#ff3b30', '#fa233b'].includes(hex.toLowerCase());
  document.documentElement.style.setProperty('--accent-text-on-pill', needsLightText ? '#ffffff' : '#000000');

  if (accentSwatches) {
    accentSwatches.querySelectorAll('.accent-swatch').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.color.toLowerCase() === hex.toLowerCase());
    });
  }

  if (persist) {
    try { localStorage.setItem('spotytube_accent', hex); } catch (e) {}
  }
}

function applyAmbientSetting(enabled, persist = true) {
  state.ambientLightEnabled = Boolean(enabled);
  if (appShell) appShell.classList.toggle('ambient-off', !state.ambientLightEnabled);
  if (ambientLightCheckbox) ambientLightCheckbox.checked = state.ambientLightEnabled;

  if (persist) {
    try { localStorage.setItem('spotytube_ambient', state.ambientLightEnabled ? '1' : '0'); } catch (e) {}
  }
}

function applyAmbientColorToUI(color) {
  if (!color || !color.rgb) return;
  state.lastAmbientColor = color;

  if (mainAmbientBackdrop) {
    const topAlpha = state.theme === 'dark' ? 0.24 : 0.11;
    const midAlpha = state.theme === 'dark' ? 0.08 : 0.035;
    mainAmbientBackdrop.style.background = `linear-gradient(180deg, rgba(${color.rgb}, ${topAlpha}) 0%, rgba(${color.rgb}, ${midAlpha}) 55%, rgba(0, 0, 0, 0) 100%)`;
  }

  if (playerGlassTint) {
    const tintAlpha = state.theme === 'dark' ? 0.26 : 0.14;
    playerGlassTint.style.background = `radial-gradient(ellipse 65% 160% at 14% 50%, rgba(${color.rgb}, ${tintAlpha}) 0%, transparent 72%)`;
  }
}

async function updateAmbientAura(videoId, thumbnailUrl) {
  if (!videoId) return;
  try {
    const res = await fetch(`/api/color?id=${videoId}&url=${encodeURIComponent(thumbnailUrl || '')}`);
    const color = await res.json();
    if (color && color.rgb) {
      applyAmbientColorToUI(color);
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.qeloraBeatGlow) {
        window.webkit.messageHandlers.qeloraBeatGlow.postMessage({
          action: 'nowPlaying',
          artwork: thumbnailUrl || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          hex: color.hex || ''
        });
      }
      return;
    }
  } catch (err) {}
}

// =============================================================================
// Native macOS Beat Glow Bridge (CoreAudio Process Tap + Metal + SwiftUI)
// =============================================================================
const beatGlowSettingsCard = document.getElementById('beatGlowSettingsCard');
const beatGlowToggle = document.getElementById('beatGlowToggle');
const beatGlowDeafBanner = document.getElementById('beatGlowDeafBanner');
const beatGlowPermBtn = document.getElementById('beatGlowPermBtn');
const beatGlowPreviewBtn = document.getElementById('beatGlowPreviewBtn');
const beatGlowCustomizeBtn = document.getElementById('beatGlowCustomizeBtn');
const beatGlowMotionDesc = document.getElementById('beatGlowMotionDesc');
const beatGlowThicknessSlider = document.getElementById('beatGlowThicknessSlider');
const beatGlowThicknessVal = document.getElementById('beatGlowThicknessVal');
const beatGlowBrightnessSlider = document.getElementById('beatGlowBrightnessSlider');
const beatGlowBrightnessVal = document.getElementById('beatGlowBrightnessVal');
const beatGlowOwnColorsToggle = document.getElementById('beatGlowOwnColorsToggle');
const beatGlowCustomColorsRow = document.getElementById('beatGlowCustomColorsRow');
const beatGlowFirstColor = document.getElementById('beatGlowFirstColor');
const beatGlowSecondColor = document.getElementById('beatGlowSecondColor');
const beatGlowLockToggle = document.getElementById('beatGlowLockToggle');
const beatGlowSystemAudioToggle = document.getElementById('beatGlowSystemAudioToggle');
const openPlayfulLyricsBtn = document.getElementById('openPlayfulLyricsBtn');
const playerPlayfulLyricsBtn = document.getElementById('playerPlayfulLyricsBtn');
const npPlayfulLyricsBtn = document.getElementById('npPlayfulLyricsBtn');
const drawerPlayfulLyricsBtn = document.getElementById('drawerPlayfulLyricsBtn');
const volumeControlGroup = document.getElementById('volumeControlGroup');
const volumePctLabel = document.getElementById('volumePctLabel');

// Settings Category Sidebar Navigation
document.querySelectorAll('#settingsSidebar .settings-nav-item').forEach(btn => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.settingsTab;
    if (!tab) return;
    document.querySelectorAll('#settingsSidebar .settings-nav-item').forEach(b => {
      b.classList.toggle('active', b.dataset.settingsTab === tab);
    });
    document.querySelectorAll('.settings-pane').forEach(p => {
      p.classList.toggle('active', p.dataset.settingsPane === tab);
    });
  });
});

function postPlayfulLyricsMessage(payload) {
  try {
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.qeloraLyrics) {
      window.webkit.messageHandlers.qeloraLyrics.postMessage(payload);
    }
  } catch (e) {}
}

function isSongActivelyPlaying() {
  return Boolean(state.isPlaying && !audio.paused && !audio.ended);
}

function isShortActivelyPlaying() {
  return Boolean(
    state.activeView === 'shorts' &&
    shortVideoEl &&
    !shortVideoEl.paused &&
    !shortVideoEl.ended &&
    shortVideoEl.readyState >= 2
  );
}

// Polled at up to 10 Hz by native macOS AppDelegate so Playful Lyrics & Beat Glow (Music + Shorts) never drift!
window.__qeloraPlaybackSnapshot = function () {
  if (isShortActivelyPlaying()) {
    const clip = (state.shorts && state.shorts.items) ? state.shorts.items[state.shorts.index] : null;
    const sid = clip ? (clip.id || '') : '';
    return JSON.stringify({
      mediaKind: 'short',
      mediaId: sid,
      trackId: state.currentTrack ? (state.currentTrack.id || '') : '',
      position: Number.isFinite(shortVideoEl.currentTime) ? shortVideoEl.currentTime : 0,
      isPlaying: true,
      muted: Boolean(state.shorts.muted || shortVideoEl.muted)
    });
  }

  const t = state.currentTrack;
  const lyricsForCurrent = Boolean(t && state.lyrics && state.lyrics.trackId === t.id);
  return JSON.stringify({
    mediaKind: 'song',
    mediaId: t ? (t.id || '') : '',
    trackId: t ? (t.id || '') : '',
    title: t ? (t.title || '') : '',
    artist: t ? (t.artist || '') : '',
    artwork: t ? (t.thumbnail || `https://i.ytimg.com/vi/${t.id}/hqdefault.jpg`) : '',
    duration: getTrackDuration() || (t && t.duration) || 210,
    position: getCurrentPlaybackTime(),
    isPlaying: isSongActivelyPlaying(),
    muted: Boolean(state.isMuted || state.volume === 0),
    syncedLyrics: lyricsForCurrent ? (state.lyrics.rawSynced || '') : '',
    plainLyrics: lyricsForCurrent ? (state.lyrics.plain || '') : '',
    lyricsLoaded: lyricsForCurrent ? Boolean(state.lyrics.loaded) : false
  });
};

let lastLyricsClockSentAt = 0;
let lastNativePlayingSent = null;
let lastNativeMediaIdSent = '';
function syncNativeLyricsClock(force = false) {
  const shortPlaying = isShortActivelyPlaying();
  const songPlaying = isSongActivelyPlaying();
  const anyPlaying = shortPlaying || songPlaying;
  const clip = shortPlaying && state.shorts && state.shorts.items ? state.shorts.items[state.shorts.index] : null;
  const mediaKind = shortPlaying ? 'short' : 'song';
  const mediaId = shortPlaying ? (clip ? clip.id : '') : (state.currentTrack ? state.currentTrack.id : '');
  const pos = shortPlaying ? (Number.isFinite(shortVideoEl.currentTime) ? shortVideoEl.currentTime : 0) : getCurrentPlaybackTime();

  if (force || anyPlaying !== lastNativePlayingSent || mediaId !== lastNativeMediaIdSent) {
    lastNativePlayingSent = anyPlaying;
    lastNativeMediaIdSent = mediaId;
    postBeatGlowMessage({
      action: 'playback',
      isPlaying: anyPlaying,
      mediaId,
      mediaKind,
      position: pos,
      muted: shortPlaying ? Boolean(state.shorts.muted || shortVideoEl.muted) : Boolean(state.isMuted || state.volume === 0)
    });
  }
  const now = performance.now();
  if (!force && (now - lastLyricsClockSentAt) < 75) return;
  lastLyricsClockSentAt = now;
  postPlayfulLyricsMessage({
    action: 'clock',
    position: getCurrentPlaybackTime(),
    isPlaying: songPlaying
  });
}

function initNativePlayfulLyricsBridge() {
  const hasNative = Boolean(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.qeloraLyrics);
  if (hasNative) {
    [npPlayfulLyricsBtn, drawerPlayfulLyricsBtn].forEach(btn => {
      if (btn) btn.style.display = 'inline-flex';
    });
  }
  const openHandler = () => {
    if (!hasNative) {
      showToast('Playful Lyrics Stage runs inside the QELORA macOS app');
      return;
    }
    if (state.currentTrack) {
      const lyricsForCurrent = Boolean(state.lyrics && state.lyrics.trackId === state.currentTrack.id);
      postPlayfulLyricsMessage({
        action: 'track',
        trackId: state.currentTrack.id || '',
        title: state.currentTrack.title || '',
        artist: state.currentTrack.artist || '',
        artwork: state.currentTrack.thumbnail || `https://i.ytimg.com/vi/${state.currentTrack.id}/hqdefault.jpg`,
        duration: getTrackDuration() || state.currentTrack.duration || 210,
        syncedLyrics: lyricsForCurrent ? (state.lyrics.rawSynced || '') : '',
        plainLyrics: lyricsForCurrent ? (state.lyrics.plain || '') : '',
        lyricsLoaded: lyricsForCurrent ? Boolean(state.lyrics.loaded) : false,
        position: getCurrentPlaybackTime(),
        isPlaying: isSongActivelyPlaying()
      });
      syncNativeLyricsClock(true);
    }
    postPlayfulLyricsMessage({ action: 'open' });
  };
  if (openPlayfulLyricsBtn) openPlayfulLyricsBtn.addEventListener('click', openHandler);
  if (playerPlayfulLyricsBtn) playerPlayfulLyricsBtn.addEventListener('click', openHandler);
  if (npPlayfulLyricsBtn) npPlayfulLyricsBtn.addEventListener('click', openHandler);
  if (drawerPlayfulLyricsBtn) drawerPlayfulLyricsBtn.addEventListener('click', openHandler);
}
initNativePlayfulLyricsBridge();

function postBeatGlowMessage(payload) {
  try {
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.qeloraBeatGlow) {
      window.webkit.messageHandlers.qeloraBeatGlow.postMessage(payload);
      return true;
    }
  } catch (e) {}
  return false;
}

function initNativeBeatGlowBridge() {
  const hasNative = Boolean(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.qeloraBeatGlow);
  if (beatGlowToggle) {
    beatGlowToggle.addEventListener('change', (e) => {
      if (!postBeatGlowMessage({ beatGlow: Boolean(e.target.checked) })) {
        showToast('Open QELORA.app on macOS to use Metal Beat Glow');
      }
    });
  }
  document.querySelectorAll('#beatGlowStyleSegmented [data-bg-style]').forEach(btn => {
    btn.addEventListener('click', () => {
      const s = btn.dataset.bgStyle;
      if (!s) return;
      document.querySelectorAll('#beatGlowStyleSegmented [data-bg-style]').forEach(b => {
        b.classList.toggle('active', b.dataset.bgStyle === s);
      });
      postBeatGlowMessage({ style: s });
    });
  });
  document.querySelectorAll('#beatGlowMotionSegmented .theme-seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.bgMotion;
      if (!m) return;
      document.querySelectorAll('#beatGlowMotionSegmented .theme-seg-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.bgMotion === m);
      });
      if (beatGlowMotionDesc) {
        beatGlowMotionDesc.textContent = m === 'steady'
          ? "One calm glow. It doesn't need to hear your music"
          : 'The light reacts to every beat';
      }
      postBeatGlowMessage({ motion: m });
    });
  });
  if (beatGlowThicknessSlider) {
    beatGlowThicknessSlider.addEventListener('input', (e) => {
      const pct = parseInt(e.target.value, 10) || 56;
      if (beatGlowThicknessVal) beatGlowThicknessVal.textContent = `${pct}%`;
      postBeatGlowMessage({ glowThickness: pct / 100 });
    });
  }
  if (beatGlowBrightnessSlider) {
    beatGlowBrightnessSlider.addEventListener('input', (e) => {
      const pct = parseInt(e.target.value, 10) || 80;
      if (beatGlowBrightnessVal) beatGlowBrightnessVal.textContent = `${pct}%`;
      postBeatGlowMessage({ glowBrightness: pct / 100 });
    });
  }
  if (beatGlowOwnColorsToggle) {
    beatGlowOwnColorsToggle.addEventListener('change', (e) => {
      const own = Boolean(e.target.checked);
      if (beatGlowCustomColorsRow) beatGlowCustomColorsRow.style.display = own ? 'flex' : 'none';
      postBeatGlowMessage({ glowOwnColors: own });
    });
  }
  if (beatGlowFirstColor) {
    beatGlowFirstColor.addEventListener('input', (e) => postBeatGlowMessage({ glowFirst: e.target.value }));
  }
  if (beatGlowSecondColor) {
    beatGlowSecondColor.addEventListener('input', (e) => postBeatGlowMessage({ glowSecond: e.target.value }));
  }
  if (beatGlowLockToggle) {
    beatGlowLockToggle.addEventListener('change', (e) => postBeatGlowMessage({ glowOnLock: Boolean(e.target.checked) }));
  }
  if (beatGlowSystemAudioToggle) {
    beatGlowSystemAudioToggle.addEventListener('change', (e) => postBeatGlowMessage({ systemAudioCapture: Boolean(e.target.checked) }));
  }
  if (beatGlowPreviewBtn) {
    beatGlowPreviewBtn.addEventListener('click', () => {
      if (!postBeatGlowMessage({ action: 'preview' })) showToast('Open QELORA.app on macOS to preview Beat Glow');
    });
  }
  if (beatGlowCustomizeBtn) {
    beatGlowCustomizeBtn.addEventListener('click', () => {
      if (!postBeatGlowMessage({ action: 'openSettings' })) showToast('Open QELORA.app on macOS for floating controls');
    });
  }
  if (beatGlowPermBtn) {
    beatGlowPermBtn.addEventListener('click', () => postBeatGlowMessage({ action: 'openPermission' }));
  }
  if (hasNative) postBeatGlowMessage({ action: 'getState' });
}

window.onNativeBeatGlowState = function (st) {
  if (!st || typeof st !== 'object') return;
  if (beatGlowToggle) beatGlowToggle.checked = Boolean(st.beatGlow);
  if (beatGlowPreviewBtn) beatGlowPreviewBtn.textContent = st.isPreviewing ? 'Previewing…' : 'Preview';
  if (beatGlowDeafBanner) {
    beatGlowDeafBanner.style.display = (st.systemAudioCapture && st.deaf && st.motion === 'music') ? 'flex' : 'none';
  }
  document.querySelectorAll('#beatGlowStyleSegmented [data-bg-style]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.bgStyle === st.style);
  });
  document.querySelectorAll('#beatGlowMotionSegmented .theme-seg-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.bgMotion === st.motion);
  });
  if (beatGlowMotionDesc) {
    beatGlowMotionDesc.textContent = st.motion === 'steady'
      ? "One calm glow. It doesn't need to hear your music"
      : 'The light reacts to every beat';
  }
  if (typeof st.glowThickness === 'number') {
    const pct = Math.round(st.glowThickness * 100);
    if (beatGlowThicknessSlider) beatGlowThicknessSlider.value = String(pct);
    if (beatGlowThicknessVal) beatGlowThicknessVal.textContent = `${pct}%`;
  }
  if (typeof st.glowBrightness === 'number') {
    const pct = Math.round(st.glowBrightness * 100);
    if (beatGlowBrightnessSlider) beatGlowBrightnessSlider.value = String(pct);
    if (beatGlowBrightnessVal) beatGlowBrightnessVal.textContent = `${pct}%`;
  }
  if (beatGlowOwnColorsToggle) beatGlowOwnColorsToggle.checked = Boolean(st.glowOwnColors);
  if (beatGlowCustomColorsRow) beatGlowCustomColorsRow.style.display = st.glowOwnColors ? 'flex' : 'none';
  if (beatGlowFirstColor && st.glowFirst) beatGlowFirstColor.value = st.glowFirst;
  if (beatGlowSecondColor && st.glowSecond) beatGlowSecondColor.value = st.glowSecond;
  if (beatGlowLockToggle) beatGlowLockToggle.checked = Boolean(st.glowOnLock);
  if (beatGlowSystemAudioToggle) beatGlowSystemAudioToggle.checked = Boolean(st.systemAudioCapture);
};

initNativeBeatGlowBridge();

if (themeToggleBtn) themeToggleBtn.addEventListener('click', toggleTheme);
if (themeSelect) {
  themeSelect.addEventListener('change', (e) => applyTheme(e.target.value, true));
}
if (ambientLightCheckbox) {
  ambientLightCheckbox.addEventListener('change', (e) => applyAmbientSetting(e.target.checked, true));
}
if (accentSwatches) {
  accentSwatches.querySelectorAll('.accent-swatch').forEach(btn => {
    btn.addEventListener('click', () => applyAccentColor(btn.dataset.color, true));
  });
}

// =============================================================================
// View Navigation + Bouncy Spring Vertical Liquid Glass Navbar Pill
// =============================================================================
let dockBounceTimer = null;

function updateDockGlassPill(viewName, animate = true) {
  if (!dockGlassPill) return;
  const activeTab = Array.from(dockTabs).find(tab => tab.dataset.view === viewName);

  dockTabs.forEach(tab => {
    const isTarget = tab === activeTab;
    tab.classList.toggle('active', isTarget);
    if (isTarget && animate) {
      tab.classList.remove('tab-pop');
      void tab.offsetWidth;
      tab.classList.add('tab-pop');
    } else if (!isTarget) {
      tab.classList.remove('tab-pop');
    }
  });

  if (!activeTab) {
    dockGlassPill.classList.add('hidden-pill');
    return;
  }

  dockGlassPill.classList.remove('hidden-pill');
  dockGlassPill.style.setProperty('--pill-x', `${activeTab.offsetLeft}px`);
  dockGlassPill.style.setProperty('--pill-y', `${activeTab.offsetTop}px`);
  dockGlassPill.style.setProperty('--pill-w', `${activeTab.offsetWidth}px`);
  dockGlassPill.style.setProperty('--pill-h', `${activeTab.offsetHeight}px`);

  if (animate) {
    dockGlassPill.classList.remove('bouncing');
    void dockGlassPill.offsetWidth;
    dockGlassPill.classList.add('bouncing');
    clearTimeout(dockBounceTimer);
    dockBounceTimer = setTimeout(() => {
      dockGlassPill.classList.remove('bouncing');
    }, 460);
  }
}

window.addEventListener('resize', () => {
  requestAnimationFrame(() => updateDockGlassPill(state.activeView, false));
});

function setLibraryTab(tabName) {
  state.libraryTab = tabName === 'downloads' ? 'downloads' : 'liked';
  if (libraryTabLiked) libraryTabLiked.classList.toggle('active', state.libraryTab === 'liked');
  if (libraryTabDownloads) libraryTabDownloads.classList.toggle('active', state.libraryTab === 'downloads');
  if (libraryLikedPane) libraryLikedPane.style.display = state.libraryTab === 'liked' ? 'block' : 'none';
  if (libraryDownloadsPane) libraryDownloadsPane.style.display = state.libraryTab === 'downloads' ? 'block' : 'none';
  if (state.libraryTab === 'liked') renderFavouritesView();
  else renderDownloadsView();
}

if (libraryTabLiked) libraryTabLiked.addEventListener('click', () => setLibraryTab('liked'));
if (libraryTabDownloads) libraryTabDownloads.addEventListener('click', () => setLibraryTab('downloads'));

function switchView(viewName, animateDock = true) {
  if (viewName === 'downloads') {
    viewName = 'favourites';
    setLibraryTab('downloads');
  }
  if (!views[viewName]) return;
  const prevView = state.activeView;
  if (viewName !== 'now-playing' && viewName !== 'artist') {
    state.lastNonNowPlayingView = viewName;
  }
  state.activeView = viewName;

  // Toggle panel visibility (re-trigger subtle spring entrance on change)
  Object.entries(views).forEach(([key, el]) => {
    if (!el) return;
    if (key === viewName) {
      if (prevView !== viewName) {
        el.classList.remove('active');
        void el.offsetWidth;
      }
      el.classList.add('active');
    } else {
      el.classList.remove('active');
    }
  });

  // Pause Short Songs video when navigating away from Shorts
  if (prevView === 'shorts' && viewName !== 'shorts') {
    pauseShortsPlayer();
  }

  // Update appShell view classes
  if (appShell) {
    appShell.classList.remove(
      'view-home', 'view-search', 'view-shorts', 'view-artists',
      'view-favourites', 'view-downloads', 'view-effects',
      'view-artist', 'view-now-playing', 'view-settings'
    );
    appShell.classList.add(`view-${viewName}`);
  }

  // Slide & bounce the navbar active pill
  updateDockGlassPill(viewName, animateDock && prevView !== viewName);

  // Refresh dynamic views when entered
  if (viewName === 'shorts') enterShortsView();
  if (viewName === 'artists') renderFollowedArtistsGrid();
  if (viewName === 'favourites') {
    renderFavouritesView();
    renderDownloadsView();
  }
  if (viewName === 'effects') renderEffectsCards();
  if (viewName === 'settings') {
    loadSettingsInfo();
    renderDislikedList();
  }
  if (viewName === 'search') {
    renderRecentSearchPills();
    renderRecentlyPlayedGrids();
  }
  if (viewName === 'now-playing') {
    updateNowPlayingView();
    if (state.lyricsOpen) renderLyricsView();
  }

  if (mainStage) mainStage.scrollTo({ top: 0, behavior: 'smooth' });
}

if (npEffectsShortcutBtn) {
  npEffectsShortcutBtn.addEventListener('click', () => switchView('effects', true));
}

dockTabs.forEach(tab => {
  tab.addEventListener('click', () => {
    const target = tab.dataset.view;
    switchView(target, true);
    if (target === 'search' && globalSearchInput) {
      setTimeout(() => globalSearchInput.focus(), 60);
    }
  });
});

if (exploreMusicLink) {
  exploreMusicLink.addEventListener('click', () => {
    switchView('search', true);
    if (globalSearchInput) setTimeout(() => globalSearchInput.focus(), 60);
  });
}

function openNowPlayingView() {
  switchView('now-playing', false);
}

if (playerCoverArt) playerCoverArt.addEventListener('click', openNowPlayingView);
if (playerTitle) playerTitle.addEventListener('click', openNowPlayingView);
if (openNowPlayingBtn) openNowPlayingBtn.addEventListener('click', openNowPlayingView);

// Clickable Artist Name in Floating Mini-Player Bar & Now Playing View
if (playerArtist) {
  playerArtist.addEventListener('click', (e) => {
    e.stopPropagation();
    if (state.currentTrack && state.currentTrack.artist) {
      openArtistView(state.currentTrack.artist, state.currentTrack.thumbnail);
    }
  });
}
if (npArtist) {
  npArtist.addEventListener('click', (e) => {
    e.stopPropagation();
    if (state.currentTrack && state.currentTrack.artist) {
      openArtistView(state.currentTrack.artist, state.currentTrack.thumbnail);
    }
  });
}

// =============================================================================
// Artist Profile & Complete Discography View (Triggered by tapping artist name)
// =============================================================================
let artistFetchToken = 0;

function formatViewBackLabel(viewName) {
  const map = {
    home: 'Back to Home',
    search: 'Back to Search',
    shorts: 'Back to Shorts',
    artists: 'Back to Artists',
    favourites: 'Back to Favourites',
    downloads: 'Back to Downloads',
    effects: 'Back to Effects',
    'now-playing': 'Back to Now Playing',
    settings: 'Back to Settings'
  };
  return map[viewName] || 'Back';
}

async function openArtistView(artistName, fallbackThumb = '') {
  const cleanName = String(artistName || '').replace(/\s*-\s*Topic$/i, '').trim();
  if (!cleanName || /^unknown artist$/i.test(cleanName)) {
    showToast('Artist information unavailable for this track');
    return;
  }

  if (state.activeView !== 'artist') {
    state.artistReturnView = state.activeView || 'favourites';
  }
  const token = ++artistFetchToken;
  state.activeArtist = { name: cleanName, tracks: [], likedByArtist: [] };

  if (artistBackLabel) artistBackLabel.textContent = formatViewBackLabel(state.artistReturnView);
  if (artistHeroName) artistHeroName.textContent = cleanName;
  if (artistHeroStats) artistHeroStats.textContent = `Loading songs...`;
  if (artistSongsHeading) artistSongsHeading.textContent = `Songs`;
  if (artistHeroAvatar) setArtworkImage(artistHeroAvatar, fallbackThumb || 'assets/figma/art-blue-hour.png');
  if (artistLikedSection) artistLikedSection.style.display = 'none';
  updateArtistFollowButton(cleanName);

  // Instantly show any already-liked songs by this artist (0ms) while full catalog loads
  const localLiked = state.likedSongs.filter(t => t && t.id && !isTrackDisliked(t.id) &&
    String(t.artist || '').toLowerCase().includes(cleanName.toLowerCase()));
  if (artistTracksList) {
    if (localLiked.length > 0) {
      renderAppleTrackList(artistTracksList, localLiked, {
        mode: 'artist',
        sourceLabel: `ARTIST · ${cleanName.toUpperCase()}`
      });
    } else {
      artistTracksList.innerHTML = `<div class="empty-table-state">Loading songs by ${escapeHtml(cleanName)}...</div>`;
    }
  }

  switchView('artist', false);

  try {
    const res = await fetch(`/api/artist?name=${encodeURIComponent(cleanName)}`);
    if (token !== artistFetchToken) return;
    const data = await res.json();
    if (token !== artistFetchToken) return;

    const tracks = (data.tracks || []).filter(t => t && t.id && !isTrackDisliked(t.id));
    const likedByArtist = (data.likedByArtist || []).filter(t => t && t.id && !isTrackDisliked(t.id));
    registerTracks(tracks);
    registerTracks(likedByArtist);

    state.activeArtist = { name: data.artist || cleanName, tracks, likedByArtist };

    if (artistHeroAvatar && (data.avatar || fallbackThumb)) {
      setArtworkImage(artistHeroAvatar, data.avatar || fallbackThumb);
    }

    const rt = formatTotalRuntime(tracks);
    const likedNote = likedByArtist.length > 0
      ? ` · ${likedByArtist.length} in your Favourites`
      : '';
    if (artistHeroStats) {
      artistHeroStats.textContent = `${tracks.length} songs${rt ? ` · ${rt}` : ''}${likedNote}`;
    }

    // Highlight user's liked songs by this artist at the top if any
    if (artistLikedSection && artistLikedGrid) {
      if (likedByArtist.length > 0) {
        artistLikedSection.style.display = 'block';
        if (artistLikedHeading) artistLikedHeading.textContent = `Liked by you (${likedByArtist.length})`;
        artistLikedGrid.innerHTML = likedByArtist.slice(0, 4).map((track, idx) => {
          const thumb = getSafeThumb(track, idx);
          const ytClass = isYtLetterboxUrl(thumb) ? ' yt-crop-thumb' : '';
          return `
            <div class="recent-track-card artist-liked-card" data-id="${escapeHtml(track.id)}">
              <div class="recent-track-art-wrap">
                <img class="recent-track-art${ytClass}" src="${escapeHtml(thumb)}" alt="${escapeHtml(track.title)}" loading="lazy">
              </div>
              <div class="recent-track-info">
                <div class="recent-track-title">${escapeHtml(track.title)}</div>
                <div class="recent-track-artist">${escapeHtml(track.artist || cleanName)}</div>
              </div>
            </div>
          `;
        }).join('');
        artistLikedGrid.querySelectorAll('.artist-liked-card').forEach(card => {
          const track = trackRegistry.get(card.dataset.id);
          if (track) {
            card.addEventListener('click', () => {
              state.currentSourceLabel = `ARTIST · ${cleanName.toUpperCase()}`;
              state.queueVibeLabel = cleanName;
              playTrack(track, tracks.length > 0 ? tracks : likedByArtist);
            });
          }
        });
      } else {
        artistLikedSection.style.display = 'none';
      }
    }

    renderAppleTrackList(artistTracksList, tracks, {
      mode: 'artist',
      sourceLabel: `ARTIST · ${cleanName.toUpperCase()}`
    });
  } catch (err) {
    if (token !== artistFetchToken) return;
    if (artistHeroStats) artistHeroStats.textContent = 'Could not load artist catalog';
    if (artistTracksList) {
      artistTracksList.innerHTML = `<div class="empty-table-state">Failed to load songs for ${escapeHtml(cleanName)}.</div>`;
    }
  }
}

if (artistBackBtn) {
  artistBackBtn.addEventListener('click', () => {
    switchView(state.artistReturnView || 'favourites', true);
  });
}

if (artistPlayAllBtn) {
  artistPlayAllBtn.addEventListener('click', () => {
    const list = state.activeArtist.tracks || [];
    if (list.length > 0) {
      state.currentSourceLabel = `ARTIST · ${state.activeArtist.name.toUpperCase()}`;
      state.queueVibeLabel = state.activeArtist.name;
      playTrack(list[0], list);
    }
  });
}

if (artistShuffleBtn) {
  artistShuffleBtn.addEventListener('click', () => {
    const list = [...(state.activeArtist.tracks || [])];
    if (list.length > 0) {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
      state.currentSourceLabel = `ARTIST · ${state.activeArtist.name.toUpperCase()}`;
      state.queueVibeLabel = state.activeArtist.name;
      playTrack(list[0], list);
    }
  });
}

// =============================================================================
// Home View — Daily Mix Hero, Made for you (5-col), Pick up & Mood Shelves
// =============================================================================
function renderPlaceholderMadeForYou() {
  if (!madeForYouGrid) return;
  madeForYouGrid.innerHTML = Array.from({ length: 5 }, (_, i) => `
    <div class="mix-card">
      <div class="mix-card-art-wrap">
        <img class="mix-card-art" src="${DEFAULT_FIGMA_ART[i % DEFAULT_FIGMA_ART.length]}" alt="" style="opacity: 0.45;">
      </div>
      <div class="mix-card-title">Loading...</div>
      <div class="mix-card-subtitle">QELORA</div>
    </div>
  `).join('');
}

function renderMixCardsInto(containerEl, tracks, allQueue, sourceLabel = 'FROM YOUR DAILY MIX') {
  if (!containerEl) return;
  containerEl.innerHTML = tracks.map((track, idx) => {
    const thumb = getSafeThumb(track, idx);
    const ytClass = isYtLetterboxUrl(thumb) ? ' yt-crop-thumb' : '';
    return `
    <div class="mix-card" data-id="${escapeHtml(track.id)}">
      <div class="mix-card-art-wrap">
        <img class="mix-card-art${ytClass}" src="${escapeHtml(thumb)}" alt="${escapeHtml(track.title)}" loading="lazy">
        <button class="mix-card-remove-btn" title="Hide this song">✕</button>
        <button class="mix-card-play-fab" title="Play ${escapeHtml(track.title)}">
          <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" style="margin-left: 2px;">
            <path d="M4 2.5v11l9.5-5.5L4 2.5z"/>
          </svg>
        </button>
      </div>
      <div class="mix-card-title">${escapeHtml(track.title)}</div>
      <div class="mix-card-subtitle artist-clickable" data-artist="${escapeHtml(track.artist || '')}" title="View all songs by ${escapeHtml(track.artist || '')}">${escapeHtml(track.artist || 'YouTube Audio')}</div>
    </div>
  `;
  }).join('');

  containerEl.querySelectorAll('.mix-card').forEach(card => {
    const id = card.dataset.id;
    const track = trackRegistry.get(id);
    if (!track) return;

    const queueForCard = [
      ...tracks,
      ...allQueue.filter(t => !tracks.some(st => st.id === t.id))
    ];

    card.addEventListener('click', (e) => {
      if (e.target.closest('.mix-card-remove-btn') || e.target.closest('.artist-clickable')) return;
      state.currentSourceLabel = sourceLabel;
      playTrack(track, queueForCard);
    });

    const artistEl = card.querySelector('.artist-clickable');
    if (artistEl) {
      artistEl.addEventListener('click', (e) => {
        e.stopPropagation();
        if (track.artist) openArtistView(track.artist, track.thumbnail);
      });
    }

    const playBtn = card.querySelector('.mix-card-play-fab');
    if (playBtn) {
      playBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        state.currentSourceLabel = sourceLabel;
        playTrack(track, queueForCard);
      });
    }

    const removeBtn = card.querySelector('.mix-card-remove-btn');
    if (removeBtn) {
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        dislikeAndRemoveTrack(track);
      });
    }
  });
}

function updateDailyMixHero(heroTrack, subtitle, topVibeLabel, allTracks) {
  if (!heroTrack) return;
  const thumb = getSafeThumb(heroTrack, 0);
  if (dailyMixHeroBg) {
    setArtworkImage(dailyMixHeroBg, thumb);
  }
  const vibeTag = (topVibeLabel || 'FOR YOU').toUpperCase();
  if (dailyMixEyebrow) {
    dailyMixEyebrow.textContent = `DAILY MIX · ${vibeTag}`;
  }
  if (dailyMixHeadline) {
    dailyMixHeadline.textContent = heroTrack.title || 'Your Daily Mix';
  }
  if (dailyMixSubcopy) {
    const artist = heroTrack.artist ? `${heroTrack.artist} · ` : '';
    dailyMixSubcopy.textContent = `${artist}${subtitle || 'Curated from the genres and songs you enjoy most.'}`;
  }
  if (dailyMixBadgeSub) {
    dailyMixBadgeSub.textContent = `01 / ${vibeTag}`;
  }
  if (dailyMixMeta && Array.isArray(allTracks)) {
    const rt = formatTotalRuntime(allTracks);
    dailyMixMeta.textContent = rt ? `${allTracks.length} songs · ${rt}` : `${allTracks.length} songs`;
  }
}

async function loadHomeRecommendations(mood = 'made_for_you', forceRefresh = false) {
  state.activeMood = mood;
  if (homeExtraShelves) {
    homeExtraShelves.innerHTML = '<div class="empty-table-state">Loading mixes for you...</div>';
  }

  try {
    const refreshParams = forceRefresh ? `&refresh=1&t=${Date.now()}` : `&t=${Date.now()}`;
    const res = await fetch(`/api/recommendations?mood=${encodeURIComponent(mood)}${refreshParams}`, { cache: 'no-store' });
    const data = await res.json();
    let sections = (data.sections || []).map(sec => ({
      ...sec,
      tracks: (sec.tracks || []).filter(t => t && t.id && !isTrackDisliked(t.id))
    })).filter(sec => sec.tracks.length > 0);

    sections.forEach(sec => registerTracks(sec.tracks));
    const allHomeTracks = [];
    const seenIds = new Set();
    sections.forEach(sec => {
      sec.tracks.forEach(t => {
        if (!seenIds.has(t.id)) {
          seenIds.add(t.id);
          allHomeTracks.push(t);
        }
      });
    });

    if (allHomeTracks.length === 0) {
      if (homeExtraShelves) homeExtraShelves.innerHTML = '';
      return;
    }

    // Update top 5 "Made for you" row + Dynamic Daily Mix Hero on made_for_you load or explicit refresh
    if (mood === 'made_for_you' || state.homeAllTracks.length === 0) {
      state.homeAllTracks = allHomeTracks;
      const topFive = allHomeTracks.slice(0, 5);
      renderMixCardsInto(madeForYouGrid, topFive, allHomeTracks, 'FROM YOUR DAILY MIX');

      if (madeForYouSubtitle && data.subtitle) {
        madeForYouSubtitle.textContent = data.subtitle;
      }

      // Dynamically update Daily Mix Hero image, featured song & genre badge from user's taste
      updateDailyMixHero(allHomeTracks[0], data.subtitle, data.topVibeLabel || data.title || 'For You', allHomeTracks);
    }

    // Render Browse shelf reliably (never empty even if made_for_you has <= 5 tracks!)
    if (homeExtraShelves) {
      let shelfTracks = mood === 'made_for_you'
        ? (allHomeTracks.length > 5 ? allHomeTracks.slice(5, 15) : allHomeTracks.slice(0, 10))
        : allHomeTracks.slice(0, 10);
      if (shelfTracks.length > 0) {
        homeExtraShelves.innerHTML = '<div class="made-for-you-grid" id="moodShelfGrid"></div>';
        const gridEl = document.getElementById('moodShelfGrid');
        renderMixCardsInto(gridEl, shelfTracks, allHomeTracks, `FROM ${(data.title || mood).toUpperCase()}`);
      } else {
        homeExtraShelves.innerHTML = '<div class="empty-table-state">No tracks found for this mood — tap Refresh.</div>';
      }
    }
  } catch (err) {
    if (homeExtraShelves) {
      homeExtraShelves.innerHTML = '';
    }
  }
}

if (refreshHomeRecsBtn) {
  refreshHomeRecsBtn.addEventListener('click', async () => {
    showToast('Refreshing personalized recommendations...');
    await loadHomeRecommendations('made_for_you', true);
    showToast('Updated your personalized mix');
  });
}

function playDailyMix() {
  if (state.homeAllTracks.length > 0) {
    state.currentSourceLabel = 'FROM YOUR DAILY MIX';
    playTrack(state.homeAllTracks[0], state.homeAllTracks);
  } else {
    searchAndPlay('indie folk chill atmospheric songs', 'FROM YOUR DAILY MIX');
  }
}

if (playDailyMixBtn) {
  playDailyMixBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    playDailyMix();
  });
}
if (dailyMixHero) {
  dailyMixHero.addEventListener('click', playDailyMix);
}

if (moodFilterBar) {
  moodFilterBar.querySelectorAll('.mood-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      moodFilterBar.querySelectorAll('.mood-pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      loadHomeRecommendations(pill.dataset.mood);
    });
  });
}

async function searchAndPlay(query, sourceLabel = 'FROM YOUR DAILY MIX') {
  showToast(`Loading "${query}"...`);
  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(query)}&limit=10`);
    const data = await res.json();
    const tracks = (data.results || []).filter(t => !isTrackDisliked(t.id));
    registerTracks(tracks);
    if (tracks.length > 0) {
      state.currentSourceLabel = sourceLabel;
      playTrack(tracks[0], [tracks[0]], { buildVibeQueue: true, searchQuery: query });
    } else {
      showToast('No tracks found');
    }
  } catch (err) {
    showToast('Could not load mix');
  }
}

// =============================================================================
// Recently Played Horizontal Cards (Shared by Home & Search)
// =============================================================================
function renderRecentlyPlayedGrids() {
  const recentTracks = state.history.filter(t => t && t.id && !isTrackDisliked(t.id)).slice(0, 4);

  const renderInto = (container, emptyMessage) => {
    if (!container) return;
    if (recentTracks.length === 0) {
      container.innerHTML = `<div class="empty-table-state" style="grid-column: 1 / -1;">${emptyMessage}</div>`;
      return;
    }

    container.innerHTML = recentTracks.map((track, idx) => {
      const thumb = getSafeThumb(track, idx);
      const ytClass = isYtLetterboxUrl(thumb) ? ' yt-crop-thumb' : '';
      return `
      <div class="recent-track-card" data-id="${escapeHtml(track.id)}">
        <div class="recent-track-art-wrap">
          <img class="recent-track-art${ytClass}" src="${escapeHtml(thumb)}" alt="${escapeHtml(track.title)}" loading="lazy">
        </div>
        <div class="recent-track-info">
          <div class="recent-track-title">${escapeHtml(track.title)}</div>
          <div class="recent-track-artist artist-clickable" title="View all songs by ${escapeHtml(track.artist || '')}">${escapeHtml(track.artist || 'YouTube Audio')}</div>
        </div>
      </div>
    `;
    }).join('');

    container.querySelectorAll('.recent-track-card').forEach(card => {
      const track = trackRegistry.get(card.dataset.id) || recentTracks.find(t => t.id === card.dataset.id);
      if (track) {
        card.addEventListener('click', (e) => {
          if (e.target.closest('.artist-clickable')) return;
          state.currentSourceLabel = 'FROM RECENTLY PLAYED';
          playTrack(track, state.history);
        });
        const artistEl = card.querySelector('.artist-clickable');
        if (artistEl) {
          artistEl.addEventListener('click', (e) => {
            e.stopPropagation();
            if (track.artist) openArtistView(track.artist, track.thumbnail);
          });
        }
      }
    });
  };

  if (pickUpCaption) {
    pickUpCaption.style.display = recentTracks.length > 0 ? 'block' : 'none';
  }
  if (homeRecentGrid) {
    if (recentTracks.length > 0) {
      homeRecentGrid.style.display = 'grid';
      renderInto(homeRecentGrid, '');
    } else {
      homeRecentGrid.style.display = 'none';
    }
  }

  renderInto(searchRecentGrid, '<strong>No listening history yet</strong>Songs you play will appear here.');
}

// =============================================================================
// Search View — Recent Pills, Mood Photo Cards & Live Results Table
// =============================================================================
function saveRecentSearch(term) {
  const clean = (term || '').trim();
  if (!clean || clean.length < 2) return;
  state.recentSearches = [
    clean,
    ...state.recentSearches.filter(item => item.toLowerCase() !== clean.toLowerCase())
  ].slice(0, 6);
  try { localStorage.setItem('spotytube_recent_searches', JSON.stringify(state.recentSearches)); } catch (e) {}
  renderRecentSearchPills();
}

function renderRecentSearchPills() {
  if (!recentSearchPills) return;
  const pills = state.recentSearches.length > 0 ? state.recentSearches : DEFAULT_RECENT_SEARCHES;
  recentSearchPills.innerHTML = pills.map(term => `
    <button class="recent-search-pill" data-term="${escapeHtml(term)}">${escapeHtml(term)}</button>
  `).join('');

  recentSearchPills.querySelectorAll('.recent-search-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      const term = btn.dataset.term;
      if (globalSearchInput) globalSearchInput.value = term;
      if (searchClearBtn) searchClearBtn.style.display = 'inline-flex';
      performSearch(term);
    });
  });
}

if (moodCardsGrid) {
  moodCardsGrid.querySelectorAll('.mood-photo-card').forEach(card => {
    card.addEventListener('click', () => {
      const label = card.dataset.label;
      const query = card.dataset.query;
      if (globalSearchInput) globalSearchInput.value = label;
      if (searchClearBtn) searchClearBtn.style.display = 'inline-flex';
      saveRecentSearch(label);
      performSearch(query, `${label} picks`);
    });
  });
}

let searchDebounceTimer = null;

function clearSearchToBrowse() {
  if (globalSearchInput) globalSearchInput.value = '';
  if (topSearchInput) topSearchInput.value = '';
  if (searchClearBtn) searchClearBtn.style.display = 'none';
  if (clearTopSearchBtn) clearTopSearchBtn.style.display = 'none';
  if (searchDefaultState) searchDefaultState.style.display = 'block';
  if (searchResultsContainer) searchResultsContainer.style.display = 'none';
}

// Top Middle Glassy Search Bar wiring (replaces Search icon in navbar)
if (topSearchInput) {
  topSearchInput.addEventListener('focus', () => {
    if (state.activeView !== 'search') switchView('search', false);
  });
  topSearchInput.addEventListener('input', () => {
    const val = topSearchInput.value;
    if (globalSearchInput) globalSearchInput.value = val;
    if (clearTopSearchBtn) clearTopSearchBtn.style.display = val.trim() ? 'inline-flex' : 'none';
    if (searchClearBtn) searchClearBtn.style.display = val.trim() ? 'inline-flex' : 'none';
    if (state.activeView !== 'search') switchView('search', false);
    clearTimeout(searchDebounceTimer);
    if (!val.trim()) {
      clearSearchToBrowse();
      return;
    }
    searchDebounceTimer = setTimeout(() => {
      saveRecentSearch(val.trim());
      performSearch(val.trim());
    }, 340);
  });
  topSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      clearTimeout(searchDebounceTimer);
      const val = topSearchInput.value.trim();
      if (val) {
        if (state.activeView !== 'search') switchView('search', false);
        saveRecentSearch(val);
        performSearch(val);
      }
    } else if (e.key === 'Escape') {
      topSearchInput.blur();
    }
  });
}
if (clearTopSearchBtn) {
  clearTopSearchBtn.addEventListener('click', () => {
    clearSearchToBrowse();
    if (topSearchInput) topSearchInput.focus();
  });
}

if (globalSearchInput) {
  globalSearchInput.addEventListener('input', (e) => {
    const query = e.target.value.trim();
    if (searchClearBtn) searchClearBtn.style.display = query ? 'inline-flex' : 'none';

    if (!query) {
      clearSearchToBrowse();
      return;
    }

    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      performSearch(query);
    }, 320);
  });

  globalSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const query = globalSearchInput.value.trim();
      if (query) {
        clearTimeout(searchDebounceTimer);
        saveRecentSearch(query);
        performSearch(query);
      }
    }
  });
}

if (searchClearBtn) {
  searchClearBtn.addEventListener('click', () => {
    clearSearchToBrowse();
    if (globalSearchInput) globalSearchInput.focus();
  });
}

if (closeSearchResultsBtn) {
  closeSearchResultsBtn.addEventListener('click', clearSearchToBrowse);
}

if (searchMicBtn) {
  const quickMoods = ['Chill lofi beats', 'Indie acoustic', 'Late night ambient', 'Soft piano focus'];
  searchMicBtn.addEventListener('click', () => {
    const pick = quickMoods[Math.floor(Math.random() * quickMoods.length)];
    if (globalSearchInput) globalSearchInput.value = pick;
    if (searchClearBtn) searchClearBtn.style.display = 'inline-flex';
    saveRecentSearch(pick);
    performSearch(pick);
  });
}

async function performSearch(query, customHeader = null) {
  if (!query) return;
  state.lastSearchQuery = query;
  if (searchDefaultState) searchDefaultState.style.display = 'none';
  if (searchResultsContainer) searchResultsContainer.style.display = 'block';
  if (searchResultsHeaderTitle) searchResultsHeaderTitle.textContent = customHeader || `Results for "${query}"`;
  if (searchResultsList) {
    searchResultsList.innerHTML = '<div class="empty-table-state">Searching YouTube audio streams...</div>';
  }

  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(query)}&limit=25`);
    const data = await res.json();
    const tracks = (data.results || []).filter(t => t && t.id && !isTrackDisliked(t.id));
    state.searchResults = registerTracks(tracks);

    if (tracks.length === 0) {
      if (searchResultsList) {
        searchResultsList.innerHTML = '<div class="empty-table-state"><strong>No results found</strong>Try another artist, song title, or mood.</div>';
      }
      return;
    }

    renderAppleTrackList(searchResultsList, tracks, {
      mode: 'search',
      sourceLabel: 'FROM SEARCH'
    });
  } catch (err) {
    if (searchResultsList) {
      searchResultsList.innerHTML = `<div class="empty-table-state">Search failed: ${escapeHtml(err.message)}</div>`;
    }
  }
}

// =============================================================================
// Shared Apple Alternating 4-Column Track Table (Favourites, Downloads, Search)
// =============================================================================
function renderAppleTrackList(containerEl, tracks, options = {}) {
  if (!containerEl) return;
  const mode = options.mode || 'favourites';
  const sourceLabel = options.sourceLabel || 'FROM YOUR LIBRARY';

  if (!tracks || tracks.length === 0) {
    if (mode === 'favourites') {
      containerEl.innerHTML = '<div class="empty-table-state"><strong>No favourites yet</strong>Tap the heart icon on any song to keep it here.</div>';
    } else if (mode === 'downloads') {
      containerEl.innerHTML = '<div class="empty-table-state"><strong>No offline downloads yet</strong>Tap the download icon on any track to save it offline.</div>';
    } else {
      containerEl.innerHTML = '<div class="empty-table-state">No tracks to display.</div>';
    }
    return;
  }

  containerEl.innerHTML = tracks.map((track, idx) => {
    const isPlayingCurrent = state.currentTrack && state.currentTrack.id === track.id;
    const isLiked = isTrackLiked(track.id);
    const isDownloaded = isTrackDownloaded(track.id);
    const isDownloading = state.downloadingTracks.has(track.id);
    const albumText = track.album || track.artist || 'Single';
    const metaLabel = mode === 'downloads'
      ? (isDownloading ? 'Downloading...' : 'Downloaded')
      : (mode === 'favourites' ? formatAddedRelative(track.addedAt) : '');

    const thumb = getSafeThumb(track, idx);
    const ytClass = isYtLetterboxUrl(thumb) ? 'yt-crop-thumb' : '';

    return `
      <div class="apple-track-row ${isPlayingCurrent ? 'active-row' : ''}" data-id="${escapeHtml(track.id)}">
        <div class="row-title-cell">
          <div class="row-art-wrap">
            <img class="${ytClass}" src="${escapeHtml(thumb)}" alt="${escapeHtml(track.title)}" loading="lazy">
            <div class="row-play-overlay">
              <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor">
                <path d="M4 2.5v11l9.5-5.5L4 2.5z"/>
              </svg>
            </div>
          </div>
          <div class="row-text-stack">
            <div class="row-track-title">${escapeHtml(track.title)}</div>
            <button type="button" class="row-track-artist artist-clickable" title="View all songs by ${escapeHtml(track.artist || '')}">${escapeHtml(track.artist || 'YouTube Audio')}</button>
          </div>
        </div>

        <div class="row-album-cell">
          <button type="button" class="artist-clickable" title="View all songs by ${escapeHtml(track.artist || albumText)}">${escapeHtml(albumText)}</button>
        </div>

        <div class="row-meta-cell">
          ${metaLabel ? `<span class="row-status-text hide-on-hover">${escapeHtml(metaLabel)}</span>` : ''}
          <div class="row-hover-actions" ${(mode === 'search' || mode === 'artist') ? 'style="opacity: 1;"' : ''}>
            <button class="row-action-icon-btn row-like-btn ${isLiked ? 'liked' : ''}" title="${isLiked ? 'Remove from Favourites' : 'Save to Favourites'}">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="${isLiked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2">
                <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>
              </svg>
            </button>
            ${mode === 'downloads' ? `
              <button class="row-action-icon-btn row-delete-dl-btn" title="Remove offline copy">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="3 6 5 6 21 6"/>
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                </svg>
              </button>
            ` : `
              <button class="row-action-icon-btn row-download-btn ${isDownloaded ? 'downloaded' : ''}" title="${isDownloaded ? 'Downloaded offline' : 'Download offline'}">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 3v12"/>
                  <polyline points="7 10 12 15 17 10"/>
                  <path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>
                </svg>
              </button>
            `}
            <button class="row-action-icon-btn row-remove-btn" title="Hide song">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="12" cy="12" r="9"/>
                <line x1="5.6" y1="5.6" x2="18.4" y2="18.4"/>
              </svg>
            </button>
          </div>
        </div>

        <div class="row-time-cell">${escapeHtml(formatTrackDurationCell(track))}</div>
      </div>
    `;
  }).join('');

  containerEl.querySelectorAll('.apple-track-row').forEach(row => {
    const id = row.dataset.id;
    const track = trackRegistry.get(id) || tracks.find(t => t.id === id);
    if (!track) return;

    row.addEventListener('click', (e) => {
      if (e.target.closest('.row-action-icon-btn') || e.target.closest('.artist-clickable')) return;
      state.currentSourceLabel = sourceLabel;
      if (mode === 'search') {
        // Start playing immediately and dynamically queue vibe/genre-matched songs!
        playTrack(track, [track], {
          buildVibeQueue: true,
          searchQuery: state.lastSearchQuery || (globalSearchInput ? globalSearchInput.value.trim() : '')
        });
      } else {
        state.queueVibeLabel = mode === 'artist' ? (state.activeArtist.name || '') : '';
        playTrack(track, tracks);
      }
    });

    row.querySelectorAll('.artist-clickable').forEach(artistBtn => {
      artistBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (track.artist) openArtistView(track.artist, track.thumbnail);
      });
    });

    const likeBtn = row.querySelector('.row-like-btn');
    if (likeBtn) {
      likeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleLike(track);
      });
    }

    const dlBtn = row.querySelector('.row-download-btn');
    if (dlBtn) {
      dlBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        downloadSong(track);
      });
    }

    const delDlBtn = row.querySelector('.row-delete-dl-btn');
    if (delDlBtn) {
      delDlBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        removeOfflineDownload(track);
      });
    }

    const removeBtn = row.querySelector('.row-remove-btn');
    if (removeBtn) {
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        dislikeAndRemoveTrack(track);
      });
    }
  });
}

// =============================================================================
// Favourites & Downloads Views
// =============================================================================
function renderFavouritesView() {
  const list = state.likedSongs.filter(t => t && t.id && !isTrackDisliked(t.id));
  if (favouritesStatLabel) {
    const rt = formatTotalRuntime(list);
    favouritesStatLabel.textContent = rt ? `${list.length} songs · ${rt}` : `${list.length} songs`;
  }
  renderAppleTrackList(favouritesList, list, {
    mode: 'favourites',
    sourceLabel: 'FROM YOUR FAVOURITES'
  });
}

function renderDownloadsView() {
  const activeList = Array.from(state.downloadingTracks.values());
  const combined = [
    ...activeList.filter(t => !state.downloadedSongs.some(d => d.id === t.id)),
    ...state.downloadedSongs.filter(t => t && t.id && !isTrackDisliked(t.id))
  ];
  if (downloadsOfflineLabel) {
    downloadsOfflineLabel.textContent = combined.length > 0
      ? `Available offline · ${state.downloadedSongs.length} saved`
      : 'Available offline';
  }
  renderAppleTrackList(downloadsList, combined, {
    mode: 'downloads',
    sourceLabel: 'FROM YOUR DOWNLOADS'
  });
}

if (playFavouritesBtn) {
  playFavouritesBtn.addEventListener('click', () => {
    const list = state.likedSongs.filter(t => t && t.id && !isTrackDisliked(t.id));
    if (list.length > 0) {
      state.currentSourceLabel = 'FROM YOUR FAVOURITES';
      playTrack(list[0], list);
    } else {
      showToast('Add songs to Favourites first');
    }
  });
}

if (smartShuffleLikedBtn) {
  smartShuffleLikedBtn.addEventListener('click', () => {
    const list = dedupeQueueList(state.likedSongs.filter(t => t && t.id && !isTrackDisliked(t.id)));
    if (list.length === 0) {
      showToast('Add songs to Liked Songs first');
      return;
    }
    // Fisher-Yates shuffle Liked Songs & turn on Smart Shuffle ✨
    const shuffled = [...list];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    state.shuffleMode = 'smart';
    if (shuffleBtn) shuffleBtn.classList.add('active');
    if (smartShuffleBadge) smartShuffleBadge.style.display = 'flex';
    state.currentSourceLabel = 'SMART SHUFFLE · LIKED SONGS';
    playTrack(shuffled[0], shuffled);
    injectSmartShufflePicks(shuffled[0], false);
  });
}

if (playDownloadsBtn) {
  playDownloadsBtn.addEventListener('click', () => {
    const list = state.downloadedSongs.filter(t => t && t.id && !isTrackDisliked(t.id));
    if (list.length > 0) {
      state.currentSourceLabel = 'FROM YOUR DOWNLOADS';
      playTrack(list[0], list);
    } else {
      showToast('No offline downloads yet');
    }
  });
}

// =============================================================================
// Favourites, Offline Downloads & Dislike Engines
// =============================================================================
function isTrackLiked(trackId) {
  return state.likedSongs.some(t => t.id === trackId);
}

function isTrackDownloaded(trackId) {
  return state.downloadedSongs.some(t => t.id === trackId);
}

function isTrackDisliked(trackId) {
  return state.dislikedSongs.some(t => t.id === trackId);
}

function updateLikeBtnState(isLiked) {
  if (playerHeartImg) playerHeartImg.style.display = isLiked ? 'none' : 'block';
  if (playerHeartFilled) playerHeartFilled.style.display = isLiked ? 'block' : 'none';
  if (npHeartImg) npHeartImg.style.display = isLiked ? 'none' : 'block';
  if (npHeartFilled) npHeartFilled.style.display = isLiked ? 'block' : 'none';
}

function updatePlayerDownloadBtnState() {
  const downloaded = Boolean(state.currentTrack && isTrackDownloaded(state.currentTrack.id));
  if (downloadIdleIcon) downloadIdleIcon.style.display = downloaded ? 'none' : 'block';
  if (downloadDoneIcon) downloadDoneIcon.style.display = downloaded ? 'block' : 'none';
  if (npDownloadImg) npDownloadImg.style.display = downloaded ? 'none' : 'block';
  if (npDownloadDone) npDownloadDone.style.display = downloaded ? 'block' : 'none';
}

async function toggleLike(track) {
  if (!track || !track.id) return;
  const alreadyLiked = isTrackLiked(track.id);

  try {
    if (alreadyLiked) {
      await fetch(`/api/favorites?id=${encodeURIComponent(track.id)}`, { method: 'DELETE' });
      state.likedSongs = state.likedSongs.filter(t => t.id !== track.id);
      showToast('Removed from Favourites');
    } else {
      const enriched = { ...track, addedAt: Date.now() };
      await fetch('/api/favorites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(enriched)
      });
      state.likedSongs = [enriched, ...state.likedSongs.filter(t => t.id !== track.id)];
      showToast('Saved to Favourites');

      if (state.autoDownloadLiked && !isTrackDownloaded(track.id)) {
        downloadSong(track, false);
      }
    }

    try { localStorage.setItem('spotytube_liked_songs', JSON.stringify(state.likedSongs)); } catch (e) {}
    if (state.currentTrack && state.currentTrack.id === track.id) {
      updateLikeBtnState(isTrackLiked(track.id));
    }
    if (state.activeView === 'favourites') renderFavouritesView();
    if (state.activeView === 'artist' && state.activeArtist.tracks.length > 0) {
      renderAppleTrackList(artistTracksList, state.activeArtist.tracks, {
        mode: 'artist',
        sourceLabel: `ARTIST · ${state.activeArtist.name.toUpperCase()}`
      });
    }
    if (state.activeView === 'search' && state.searchResults.length > 0 && searchResultsContainer.style.display !== 'none') {
      renderAppleTrackList(searchResultsList, state.searchResults, { mode: 'search', sourceLabel: 'FROM SEARCH' });
    }
  } catch (err) {
    showToast('Failed to update Favourites');
  }
}

async function downloadSong(track, alertUser = true) {
  if (!track || !track.id) return;
  if (isTrackDownloaded(track.id)) {
    if (alertUser) showToast('Already available offline');
    return;
  }
  if (state.downloadingTracks.has(track.id)) {
    if (alertUser) showToast(`Already downloading "${track.title}"...`);
    return;
  }

  state.downloadingTracks.set(track.id, track);
  if (state.activeView === 'downloads') renderDownloadsView();
  if (alertUser) showToast(`Downloading "${track.title}"...`);

  try {
    const res = await fetch('/api/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ track, bitrate: state.currentBitrate })
    });
    const result = await res.json();
    if (!result.success) {
      state.downloadingTracks.delete(track.id);
      if (alertUser) showToast(`Download failed: ${result.error || 'Server error'}`);
      if (state.activeView === 'downloads') renderDownloadsView();
      return;
    }

    if (result.alreadyDownloaded) {
      state.downloadingTracks.delete(track.id);
      if (!isTrackDownloaded(track.id)) state.downloadedSongs.unshift(track);
      updatePlayerDownloadBtnState();
      if (state.activeView === 'downloads') renderDownloadsView();
      if (alertUser) showToast(`"${track.title}" is available offline`);
      return;
    }

    // Poll until background MP3 download completes cleanly on disk
    let attempts = 0;
    const poll = setInterval(async () => {
      attempts++;
      try {
        const sRes = await fetch(`/api/download/status?id=${encodeURIComponent(track.id)}`);
        const status = await sRes.json();
        if (status.isDownloaded) {
          clearInterval(poll);
          state.downloadingTracks.delete(track.id);
          if (!isTrackDownloaded(track.id)) {
            state.downloadedSongs.unshift({ ...track, downloadedAt: Date.now() });
          }
          try { localStorage.setItem('spotytube_downloaded_songs', JSON.stringify(state.downloadedSongs)); } catch (e) {}
          updatePlayerDownloadBtnState();
          if (state.activeView === 'downloads') renderDownloadsView();
          if (alertUser) showToast(`Downloaded "${track.title}" for offline playback`);
        } else if (!status.isDownloading || attempts >= 45) {
          clearInterval(poll);
          state.downloadingTracks.delete(track.id);
          if (state.activeView === 'downloads') renderDownloadsView();
        }
      } catch (e) {
        if (attempts >= 45) {
          clearInterval(poll);
          state.downloadingTracks.delete(track.id);
        }
      }
    }, 2000);
  } catch (err) {
    state.downloadingTracks.delete(track.id);
    if (alertUser) showToast(`Download error: ${err.message}`);
    if (state.activeView === 'downloads') renderDownloadsView();
  }
}

async function removeOfflineDownload(track) {
  if (!track || !track.id) return;
  try {
    await fetch(`/api/download?id=${encodeURIComponent(track.id)}`, { method: 'DELETE' });
    state.downloadedSongs = state.downloadedSongs.filter(t => t.id !== track.id);
    try { localStorage.setItem('spotytube_downloaded_songs', JSON.stringify(state.downloadedSongs)); } catch (e) {}
    updatePlayerDownloadBtnState();
    renderDownloadsView();
    showToast(`Removed offline copy of "${track.title}"`);
  } catch (err) {
    showToast('Failed to remove download');
  }
}

async function dislikeAndRemoveTrack(track) {
  if (!track || !track.id) return;

  if (state.currentTrack && state.currentTrack.id === track.id) {
    if (state.queue.length > 1) {
      playNextTrack(false);
    } else {
      audio.pause();
      state.isPlaying = false;
      updatePlayPauseUI(false);
    }
  }

  if (!state.dislikedSongs.some(t => t.id === track.id)) {
    state.dislikedSongs.unshift({ ...track, dislikedAt: Date.now() });
  }
  state.queue = state.queue.filter(t => t.id !== track.id);
  state.likedSongs = state.likedSongs.filter(t => t.id !== track.id);
  state.downloadedSongs = state.downloadedSongs.filter(t => t.id !== track.id);
  state.history = state.history.filter(t => t.id !== track.id);

  document.querySelectorAll(`[data-id="${CSS.escape(track.id)}"]`).forEach(el => {
    el.classList.add('removing');
    setTimeout(() => el.remove(), 240);
  });

  try {
    await fetch('/api/disliked', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(track)
    });
  } catch (err) {}

  showToast(`Hidden "${track.title}"`, () => undoDislike(track.id));
  renderDislikedList();
  updateQueueUI();
}

async function undoDislike(trackId) {
  if (!trackId) return;
  state.dislikedSongs = state.dislikedSongs.filter(t => t.id !== trackId);
  try {
    await fetch(`/api/disliked?id=${encodeURIComponent(trackId)}`, { method: 'DELETE' });
    showToast('Restored song');
    renderDislikedList();
  } catch (err) {
    showToast('Failed to restore song');
  }
}

function renderDislikedList() {
  if (!dislikedSongsList) return;
  if (state.dislikedSongs.length === 0) {
    dislikedSongsList.innerHTML = '<div class="setting-sub">No hidden songs.</div>';
    return;
  }

  dislikedSongsList.innerHTML = state.dislikedSongs.map(t => `
    <div class="disliked-row">
      <div style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
        <span style="font-weight: 600; font-size: 13px;">${escapeHtml(t.title)}</span>
        <span class="setting-sub" style="margin-left: 6px;">${escapeHtml(t.artist || '')}</span>
      </div>
      <button class="secondary-btn restore-disliked-btn" data-id="${escapeHtml(t.id)}" style="height: 28px; padding: 0 12px; font-size: 11px;">Restore</button>
    </div>
  `).join('');

  dislikedSongsList.querySelectorAll('.restore-disliked-btn').forEach(btn => {
    btn.addEventListener('click', () => undoDislike(btn.dataset.id));
  });
}

// =============================================================================
// Core Audio Player, Fast-Start Apple HLS & Any-Duration Seeking Engine
// =============================================================================
let playbackSessionId = 0;
let lastValidPlaybackTime = 0;
let streamRecoveryAttempts = 0;
let currentStreamMode = 'hls';
let streamTimeOffset = 0;
let lastPlaybackSaveAt = 0;
let prewarmedTrackId = null;
let autoplayFetchPromise = null;
let isSwitchingTrack = false;
let pendingTrackStartTime = 0;

function getCurrentPlaybackTime() {
  if (isSwitchingTrack) return pendingTrackStartTime;
  const raw = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
  return streamTimeOffset + raw;
}

function getTrackDuration() {
  const trackDur = (state.currentTrack && typeof state.currentTrack.duration === 'number' && state.currentTrack.duration > 0)
    ? state.currentTrack.duration
    : 0;
  if (Number.isFinite(audio.duration) && audio.duration > 0) {
    const effectiveDur = streamTimeOffset + audio.duration;
    if (trackDur > effectiveDur + 5) {
      return trackDur;
    }
    return effectiveDur;
  }
  return trackDur;
}

function showBufferingState(isBuffering) {
  state.isBuffering = isBuffering;
  if (mainPlayPauseBtn) {
    if (isBuffering) {
      mainPlayPauseBtn.innerHTML = '<div class="buffering-spinner"></div>';
    } else {
      updatePlayPauseUI(state.isPlaying);
    }
  }
  if (npPlayPauseBtn) {
    if (isBuffering) {
      npPlayPauseBtn.innerHTML = '<div class="buffering-spinner"></div>';
    } else {
      updatePlayPauseUI(state.isPlaying);
    }
  }
}

function updatePlayPauseUI(playing) {
  if (!state.isBuffering && mainPlayPauseBtn) {
    mainPlayPauseBtn.innerHTML = playing ? `
      <svg id="pauseIcon" viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
        <rect x="6" y="4.5" width="4.4" height="15" rx="1.4"/>
        <rect x="13.6" y="4.5" width="4.4" height="15" rx="1.4"/>
      </svg>
    ` : `
      <svg id="playIcon" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" style="margin-left: 2px;">
        <path d="M7 4.8v14.4a.8.8 0 0 0 1.22.68l11.4-7.2a.8.8 0 0 0 0-1.36L8.22 4.12A.8.8 0 0 0 7 4.8z"/>
      </svg>
    `;
  }

  if (!state.isBuffering && npPlayPauseBtn) {
    npPlayPauseBtn.innerHTML = playing ? `
      <svg id="npPauseIcon" viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
        <rect x="6" y="4.5" width="4.2" height="15" rx="1.4"/>
        <rect x="13.8" y="4.5" width="4.2" height="15" rx="1.4"/>
      </svg>
    ` : `
      <svg id="npPlayIcon" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" style="margin-left: 2px;">
        <path d="M7 4.8v14.4a.8.8 0 0 0 1.22.68l11.4-7.2a.8.8 0 0 0 0-1.36L8.22 4.12A.8.8 0 0 0 7 4.8z"/>
      </svg>
    `;
  }

  syncNativePlaybackNotification();
}

function getNextUpcomingTrack() {
  if (state.queue.length === 0) return null;
  if (state.queueIndex >= 0 && state.queueIndex < state.queue.length - 1) {
    return state.queue[state.queueIndex + 1];
  }
  if (state.repeatMode === 'all' && state.queue.length > 0) {
    return state.queue[0];
  }
  return null;
}

function updateNowPlayingView() {
  const track = state.currentTrack;
  if (track) {
    const thumb = getSafeThumb(track, 0);
    setArtworkImage(npCoverArt, thumb);
    if (npSourceEyebrow) npSourceEyebrow.textContent = state.currentSourceLabel || 'FROM YOUR DAILY MIX';
    if (npTitle) npTitle.textContent = track.title;
    if (npArtist) npArtist.textContent = track.artist || 'YouTube Audio';
    if (npQualityMeta) {
      const deviceLabel = isAndroidRuntime() ? 'Playing on Android' : 'Playing on this Mac';
      npQualityMeta.textContent = `${getQualityDisplayLabel()} · ${deviceLabel}`;
    }
    updateLikeBtnState(isTrackLiked(track.id));
    updatePlayerDownloadBtnState();
  }

  const next = getNextUpcomingTrack();
  if (next) {
    setArtworkImage(npUpNextArt, getSafeThumb(next, 1));
    if (npUpNextTitle) npUpNextTitle.textContent = next.title;
    if (npUpNextArtist) npUpNextArtist.textContent = next.artist || 'YouTube Audio';
  } else {
    setArtworkImage(npUpNextArt, 'assets/figma/art-soft-focus.png');
    if (npUpNextTitle) npUpNextTitle.textContent = 'Autoplay next';
    if (npUpNextArtist) npUpNextArtist.textContent = 'Similar songs will queue automatically';
  }
}

function savePlaybackProgress(force = false) {
  if (!state.currentTrack || !state.currentTrack.id) return;
  const now = Date.now();
  if (!force && now - lastPlaybackSaveAt < 4000) return;
  lastPlaybackSaveAt = now;
  const cur = getCurrentPlaybackTime();
  const payload = {
    track: state.currentTrack,
    currentTime: cur > 0 ? Math.floor(cur) : Math.floor(lastValidPlaybackTime),
    queue: state.queue.slice(0, 30),
    queueIndex: state.queueIndex,
    bitrate: state.currentBitrate,
    sourceLabel: state.currentSourceLabel,
    savedAt: now
  };
  try {
    localStorage.setItem('spotytube_last_playback', JSON.stringify(payload));
  } catch (e) {}
}

function cancelPendingQualityUpgrade() {
  if (hqUpgradeTimer) {
    clearTimeout(hqUpgradeTimer);
    hqUpgradeTimer = null;
  }
  hqUpgradeInFlight = false;
  try {
    standbyAudio.pause();
    standbyAudio.removeAttribute('src');
    standbyAudio.load();
  } catch (e) {}
}

function scheduleQualityUpgrade(trackId, sessionId, targetQuality) {
  cancelPendingQualityUpgrade();
  if (!trackId || !targetQuality || targetQuality === 'low' || isAndroidRuntime()) return;

  let attempts = 0;
  const poll = async () => {
    if (sessionId !== playbackSessionId || !state.currentTrack || state.currentTrack.id !== trackId) return;
    attempts++;
    if (attempts > 45) return; // Give up gracefully after ~90s while low keeps playing seamlessly

    if (isScrubberDragging || !isSongActivelyPlaying()) {
      hqUpgradeTimer = setTimeout(poll, 2000);
      return;
    }

    try {
      const curPos = Math.floor(getCurrentPlaybackTime());
      const res = await fetch(`/api/hq-status?id=${encodeURIComponent(trackId)}&target=${encodeURIComponent(targetQuality)}&pos=${curPos}`);
      if (sessionId !== playbackSessionId) return;
      if (res.ok) {
        const data = await res.json();
        if (data && data.ready && data.url) {
          performSeamlessQualitySwap(trackId, sessionId, data.url, data.quality || targetQuality);
          return;
        }
      }
    } catch (e) {}

    hqUpgradeTimer = setTimeout(poll, 2000);
  };

  // Start checking once fast-start playback has smoothly settled (2.2s)
  hqUpgradeTimer = setTimeout(poll, 2200);
}

function performSeamlessQualitySwap(trackId, sessionId, hqUrl, hqQuality) {
  if (hqUpgradeInFlight || sessionId !== playbackSessionId) return;
  hqUpgradeInFlight = true;

  const nextEl = standbyAudio;
  let cleanedUp = false;
  let timeoutId = null;

  const cleanupListeners = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    clearTimeout(timeoutId);
    nextEl.removeEventListener('loadedmetadata', onMetaReady);
    nextEl.removeEventListener('canplay', onCanPlay);
    nextEl.removeEventListener('seeked', onSeeked);
    nextEl.removeEventListener('error', onFail);
  };

  const onFail = () => {
    cleanupListeners();
    hqUpgradeInFlight = false;
    try { nextEl.pause(); nextEl.removeAttribute('src'); nextEl.load(); } catch (e) {}
  };

  let seekInitiated = false;
  const onMetaReady = () => {
    if (seekInitiated || sessionId !== playbackSessionId || isScrubberDragging || !isSongActivelyPlaying()) return;
    seekInitiated = true;
    try {
      const targetTime = Math.max(0, getCurrentPlaybackTime() + 0.14);
      nextEl.currentTime = targetTime;
    } catch (e) {
      onFail();
    }
  };

  const onCanPlay = () => {
    if (!seekInitiated) onMetaReady();
  };

  const onSeeked = () => {
    if (sessionId !== playbackSessionId || isScrubberDragging || !isSongActivelyPlaying()) {
      onFail();
      return;
    }
    cleanupListeners();
    const targetVol = state.isMuted ? 0 : Math.max(0, Math.min(1, state.volume));
    nextEl.volume = 0;
    nextEl.playbackRate = audio.playbackRate || 1;

    nextEl.play().then(() => {
      if (sessionId !== playbackSessionId) {
        onFail();
        return;
      }
      // Fine-align playhead right before crossfade
      const liveTime = getCurrentPlaybackTime();
      if (Math.abs(nextEl.currentTime - liveTime) > 0.25) {
        try { nextEl.currentTime = liveTime + 0.04; } catch (e) {}
      }

      // Silky 180ms equal-power crossfade — zero stop, zero pop, zero gap!
      const oldEl = audio;
      const steps = 9;
      let step = 0;
      const fadeTimer = setInterval(() => {
        step++;
        if (sessionId !== playbackSessionId) {
          clearInterval(fadeTimer);
          onFail();
          return;
        }
        const t = step / steps;
        const volNow = state.isMuted ? 0 : Math.max(0, Math.min(1, state.volume));
        nextEl.volume = Math.min(1, volNow * Math.sin(t * Math.PI * 0.5));
        oldEl.volume = Math.max(0, volNow * Math.cos(t * Math.PI * 0.5));

        if (step >= steps) {
          clearInterval(fadeTimer);
          // Atomically swap active audio element!
          nextEl.volume = volNow;
          audio = nextEl;
          standbyAudio = oldEl;
          streamTimeOffset = 0;
          currentStreamMode = 'hls';
          state.activeStreamQuality = hqQuality;
          state.currentPlaybackSource = 'hq-upgraded';
          hqUpgradeInFlight = false;
          try {
            oldEl.pause();
            oldEl.removeAttribute('src');
            oldEl.load();
          } catch (e) {}
          updateNowPlayingView();
          syncNativeLyricsClock(true);
        }
      }, 20);
    }).catch(() => onFail());
  };

  timeoutId = setTimeout(onFail, 10000);
  nextEl.addEventListener('loadedmetadata', onMetaReady);
  nextEl.addEventListener('canplay', onCanPlay);
  nextEl.addEventListener('seeked', onSeeked);
  nextEl.addEventListener('error', onFail);

  try {
    nextEl.volume = 0;
    nextEl.src = hqUrl;
    nextEl.load();
  } catch (e) {
    onFail();
  }
}

function loadAndPlayUrl(url, sessionId, startAtSeconds = 0, offsetSeconds = 0) {
  if (sessionId !== playbackSessionId) return;

  isSwitchingTrack = false;
  pendingTrackStartTime = 0;
  streamTimeOffset = Math.max(0, Math.floor(offsetSeconds || 0));
  audio.volume = state.isMuted ? 0 : Math.max(0, Math.min(1, state.volume));
  audio.src = url;

  const localSeekTarget = Math.max(0, startAtSeconds - streamTimeOffset);
  if (localSeekTarget > 0.5) {
    const seekOnceReady = () => {
      audio.removeEventListener('loadedmetadata', seekOnceReady);
      audio.removeEventListener('canplay', seekOnceReady);
      if (sessionId !== playbackSessionId) return;
      try {
        const dur = Number.isFinite(audio.duration) ? audio.duration : localSeekTarget + 1;
        const target = Math.max(0, Math.min(localSeekTarget, dur > 1 ? dur - 0.5 : dur));
        if (target > 0) audio.currentTime = target;
      } catch (e) {}
    };
    audio.addEventListener('loadedmetadata', seekOnceReady);
    audio.addEventListener('canplay', seekOnceReady);
  }

  audio.play().then(() => {
    if (sessionId !== playbackSessionId) return;
    state.isPlaying = true;
    showBufferingState(false);
    updatePlayPauseUI(true);
  }).catch(e => {
    if (sessionId !== playbackSessionId) return;
    console.log('Audio playback starting:', e.message);
  });
}

function recoverPlaybackAt(resumeSec) {
  if (!state.currentTrack || !state.currentTrack.id) return;
  const sessionId = playbackSessionId;
  const trackId = state.currentTrack.id;
  const safeResume = Math.max(0, Math.floor(resumeSec || 0));

  showBufferingState(true);
  const fallbackQuality = state.currentBitrate || 'low';

  if (currentStreamMode === 'file' || isAndroidRuntime()) {
    currentStreamMode = 'file';
    const recoveryUrl = `/api/stream?id=${encodeURIComponent(trackId)}&quality=${encodeURIComponent(fallbackQuality)}&r=${Date.now()}`;
    setTimeout(() => {
      if (sessionId !== playbackSessionId || !state.currentTrack || state.currentTrack.id !== trackId) return;
      loadAndPlayUrl(recoveryUrl, sessionId, safeResume, 0);
    }, 400);
    return;
  }

  const recoveryUrl = safeResume > 2
    ? `/api/hls/${trackId}/${fallbackQuality}/t${safeResume}/playlist.m3u8?r=${Date.now()}`
    : `/api/hls/${trackId}/${fallbackQuality}/playlist.m3u8?r=${Date.now()}`;
  currentStreamMode = 'hls';

  setTimeout(() => {
    if (sessionId !== playbackSessionId || !state.currentTrack || state.currentTrack.id !== trackId) return;
    loadAndPlayUrl(recoveryUrl, sessionId, safeResume, safeResume > 2 ? safeResume : 0);
  }, 400);
}

const playedQueueIds = new Set();
const playedQueueTitleKeys = new Set();
let smartShufflePromise = null;

function songTitleFingerprint(title) {
  return String(title || '').toLowerCase()
    .replace(/[\(\[\{].*?[\)\]\}]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(official|video|audio|lyrics?|lyric|song|music|full|hd|4k|mv|remastered|version|feat|ft)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function isSameSongTitleClient(a, b) {
  const ka = songTitleFingerprint(a);
  const kb = songTitleFingerprint(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  if (ka.length >= 8 && kb.length >= 8 && (ka.includes(kb) || kb.includes(ka))) return true;
  const wa = new Set(ka.split(' ').filter(w => w.length >= 2));
  const wb = new Set(kb.split(' ').filter(w => w.length >= 2));
  if (wa.size === 0 || wb.size === 0) return false;
  let overlap = 0;
  wa.forEach(w => { if (wb.has(w)) overlap++; });
  return overlap / Math.min(wa.size, wb.size) >= 0.72;
}

function dedupeQueueList(list, preserveTrack = null) {
  const seenIds = new Set();
  const seenTitles = [];
  const out = [];
  const tryAdd = (t) => {
    if (!t || !t.id || isTrackDisliked(t.id)) return false;
    if (seenIds.has(t.id)) return false;
    if (t.title && seenTitles.some(prev => isSameSongTitleClient(prev, t.title))) return false;
    seenIds.add(t.id);
    if (t.title) seenTitles.push(t.title);
    out.push(t);
    return true;
  };
  if (preserveTrack && preserveTrack.id) {
    // Keep preserveTrack's exact id while keeping list order if present
    const idx = Array.isArray(list) ? list.findIndex(x => x && x.id === preserveTrack.id) : -1;
    if (idx === -1) tryAdd(preserveTrack);
  }
  if (Array.isArray(list)) {
    for (const item of list) tryAdd(item);
  }
  return out;
}

async function injectSmartShufflePicks(seedTrack, silent = false) {
  if (!seedTrack || !seedTrack.id) return false;
  if (smartShufflePromise) return smartShufflePromise;

  smartShufflePromise = (async () => {
    try {
      const existingIds = new Set(state.queue.map(t => t && t.id).filter(Boolean));
      existingIds.add(seedTrack.id);
      playedQueueIds.forEach(id => existingIds.add(id));

      const existingTitles = state.queue.map(t => t && t.title).filter(Boolean);
      if (seedTrack.title) existingTitles.push(seedTrack.title);

      const params = new URLSearchParams({
        id: seedTrack.id,
        title: seedTrack.title || '',
        artist: seedTrack.artist || '',
        limit: '10',
        exclude: Array.from(existingIds).slice(-120).join(','),
        excludeTitles: existingTitles.slice(-45).join('||')
      });
      const res = await fetch(`/api/smart-shuffle?${params.toString()}`);
      if (!res.ok) return false;
      const data = await res.json();
      const picks = (data.tracks || []).filter(t => {
        if (!t || !t.id || existingIds.has(t.id) || isTrackDisliked(t.id)) return false;
        if (existingTitles.some(prev => isSameSongTitleClient(prev, t.title))) return false;
        existingIds.add(t.id);
        if (t.title) existingTitles.push(t.title);
        return true;
      }).map(t => ({ ...t, smartPick: true }));

      if (picks.length === 0) return false;
      registerTracks(picks);

      // Interleave Smart Picks cleanly into upcoming queue (every 2 tracks, zero duplicates!)
      const before = state.queue.slice(0, state.queueIndex + 1);
      const upcoming = state.queue.slice(state.queueIndex + 1).filter(t => t && !t.smartPick);
      const mergedUpcoming = [];
      let u = 0;
      let p = 0;
      while (u < upcoming.length || p < picks.length) {
        if (p < picks.length && (mergedUpcoming.length === 0 || mergedUpcoming.length % 2 === 1 || u >= upcoming.length)) {
          mergedUpcoming.push(picks[p++]);
        } else if (u < upcoming.length) {
          mergedUpcoming.push(upcoming[u++]);
        } else {
          break;
        }
      }
      state.queue = dedupeQueueList([...before, ...mergedUpcoming], state.currentTrack);
      state.queueIndex = Math.max(0, state.queue.findIndex(t => t.id === (state.currentTrack && state.currentTrack.id)));
      state.queueVibeLabel = `Smart · ${data.vibeLabel || 'Vibe Match'}`;
      updateQueueUI();
      updateNowPlayingView();
      scheduleQueuePreload();
      if (!silent) showToast(`Smart Shuffle ✨ · ${data.vibeLabel || 'Matched your vibe'}`);
      return true;
    } catch (e) {
      return false;
    } finally {
      smartShufflePromise = null;
    }
  })();

  return smartShufflePromise;
}

async function playTrack(track, queueListArg = null, options = {}) {
  if (!track || !track.id) return;
  if (state.remoteTarget && !options.localOnly) {
    sendRemoteCommand('playTrack', { track, queue: queueListArg ? queueListArg.slice(0, 20) : null });
    showToast(`Playing on ${state.remoteTarget.deviceName}`);
    return;
  }
  pauseShortsPlayer();
  registerTrack(track);
  state.currentTrack = track;
  playedQueueIds.add(track.id);
  const playedKey = songTitleFingerprint(track.title);
  if (playedKey.length >= 3) playedQueueTitleKeys.add(playedKey);

  const sessionId = ++playbackSessionId;
  const startAtSeconds = Math.max(0, options.startAtSeconds || 0);
  const forceQuality = Boolean(options.forceQuality);
  // Immediately halt previous song's audio & isolate clock so old song's timestamp NEVER leaks into Playful Lyrics!
  isSwitchingTrack = true;
  pendingTrackStartTime = startAtSeconds;
  cancelPendingQualityUpgrade();
  try { audio.pause(); } catch (e) {}
  state.isPlaying = false;
  streamTimeOffset = 0;
  lastValidPlaybackTime = startAtSeconds;
  streamRecoveryAttempts = 0;
  prewarmedTrackId = null;
  syncNativeLyricsClock(true);

  // Set Queue with STRICT zero-duplicate enforcement (by ID AND normalized song title)
  if (queueListArg && Array.isArray(queueListArg)) {
    state.queue = dedupeQueueList(queueListArg, track);
    registerTracks(state.queue);
    state.queueIndex = state.queue.findIndex(t => t.id === track.id);
    if (state.queueIndex === -1) {
      state.queue = dedupeQueueList([track, ...state.queue], track);
      state.queueIndex = 0;
    }
  } else {
    const existingIdx = state.queue.findIndex(t => t && (t.id === track.id || isSameSongTitleClient(t.title, track.title)));
    if (existingIdx === -1) {
      state.queue.unshift(track);
      state.queueIndex = 0;
    } else {
      state.queue[existingIdx] = track;
      state.queueIndex = existingIdx;
    }
    state.queue = dedupeQueueList(state.queue, track);
    state.queueIndex = Math.max(0, state.queue.findIndex(t => t.id === track.id));
  }

  // Update Mini-Player & Now Playing metadata
  const thumb = getSafeThumb(track, 0);
  setArtworkImage(playerCoverImg, thumb);
  if (playerTitle) { playerTitle.textContent = track.title; playerTitle.title = track.title; }
  if (playerArtist) { playerArtist.textContent = track.artist || 'YouTube Audio'; playerArtist.title = track.artist || ''; }
  if (totalTimeLabel) totalTimeLabel.textContent = formatDuration(track.duration);
  if (npTotalTime) npTotalTime.textContent = formatDuration(track.duration);

  updateLikeBtnState(isTrackLiked(track.id));
  updatePlayerDownloadBtnState();

  if (startAtSeconds === 0) {
    updateScrubberVisuals(0, 0);
    if (progressBuffer) progressBuffer.style.width = '0%';
    if (npProgressBuffer) npProgressBuffer.style.width = '0%';
  }

  showBufferingState(true);
  updateAmbientAura(track.id, track.thumbnail);
  fetchTrackLyrics(track);

  if (!options.skipHistory) {
    recordTrackHistory(track);
  }

  updateQueueUI();
  updateNowPlayingView();

  // Highlight active rows across tables
  document.querySelectorAll('.apple-track-row').forEach(row => {
    row.classList.toggle('active-row', row.dataset.id === track.id);
  });

  // MediaSession metadata
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist || 'QELORA',
      album: 'QELORA',
      artwork: [{ src: thumb, sizes: '512x512', type: 'image/jpeg' }]
    });
  }

  savePlaybackProgress(true);
  syncHostPlaybackToRemote(true);

  // Populate vibe/genre-matched queue immediately when played from Search, or top up end of queue
  if (options.buildVibeQueue) {
    populateVibeQueueForTrack(track, sessionId, options.searchQuery || '');
  } else if (state.shuffleMode === 'smart') {
    const remainingSmart = state.queue.slice(state.queueIndex + 1).filter(t => t && t.smartPick).length;
    if (remainingSmart < 2) injectSmartShufflePicks(track, true);
  } else if (state.queueIndex >= state.queue.length - 1) {
    ensureUpcomingQueue(track);
  }

  // Resolve optimal playback URL: offline MP3 -> disk cache -> HQ cache -> fast-start low HLS + silent HQ upgrade
  cancelPendingQualityUpgrade();
  try {
    const qualityParam = encodeURIComponent(state.currentBitrate || 'auto');
    const resolveUrl = `/api/play-url?id=${track.id}&quality=${qualityParam}${forceQuality ? '&forceQuality=1' : ''}`;
    const res = await fetch(resolveUrl);
    if (sessionId !== playbackSessionId) return;
    if (res.ok) {
      const info = await res.json();
      if (sessionId !== playbackSessionId) return;
      currentStreamMode = info.mode || 'hls';
      state.currentPlaybackSource = info.source || 'hls-stream';
      state.activeStreamQuality = info.quality || 'low';
      updateNowPlayingView();

      if (currentStreamMode === 'hls' && startAtSeconds > 4) {
        const seekSec = Math.floor(startAtSeconds);
        loadAndPlayUrl(`/api/hls/${track.id}/${info.quality || 'low'}/t${seekSec}/playlist.m3u8`, sessionId, seekSec, seekSec);
      } else {
        loadAndPlayUrl(info.url, sessionId, startAtSeconds, 0);
      }
      if (info.upgradeTarget) {
        scheduleQualityUpgrade(track.id, sessionId, info.upgradeTarget);
      }
      return;
    }
  } catch (err) {
    console.warn('play-url resolver fallback:', err);
  }

  if (sessionId !== playbackSessionId) return;
  currentStreamMode = 'hls';
  state.currentPlaybackSource = 'hls-fast-start';
  state.activeStreamQuality = 'low';
  if (startAtSeconds > 4) {
    const seekSec = Math.floor(startAtSeconds);
    loadAndPlayUrl(`/api/hls/${track.id}/low/t${seekSec}/playlist.m3u8`, sessionId, seekSec, seekSec);
  } else {
    loadAndPlayUrl(`/api/hls/${track.id}/low/playlist.m3u8`, sessionId, startAtSeconds, 0);
  }
  if (state.currentBitrate !== 'low') {
    scheduleQualityUpgrade(track.id, sessionId, state.currentBitrate === 'auto' ? '192k' : state.currentBitrate);
  }
}

function togglePlayPause() {
  if (state.remoteTarget) {
    sendRemoteCommand('toggle');
    return;
  }
  if (!state.currentTrack) {
    if (state.queue.length > 0) {
      playTrack(state.queue[0]);
    } else if (state.likedSongs.length > 0) {
      state.currentSourceLabel = 'FROM YOUR FAVOURITES';
      playTrack(state.likedSongs[0], state.likedSongs);
    } else if (state.history.length > 0) {
      state.currentSourceLabel = 'FROM RECENTLY PLAYED';
      playTrack(state.history[0], state.history);
    } else {
      playDailyMix();
    }
    return;
  }

  if (!audio.src || audio.src === window.location.href) {
    playTrack(state.currentTrack, state.queue.length > 0 ? state.queue : null, {
      startAtSeconds: lastValidPlaybackTime,
      skipHistory: true
    });
    return;
  }

  if (audio.paused) {
    audio.play().catch(e => console.log('Play resume err:', e.message));
    state.isPlaying = true;
    updatePlayPauseUI(true);
  } else {
    audio.pause();
    state.isPlaying = false;
    updatePlayPauseUI(false);
    savePlaybackProgress(true);
  }
}

// Smart Vibe & Genre Queue Builder (Triggered immediately when playing from Search)
async function populateVibeQueueForTrack(seedTrack, sessionId, searchQuery = '') {
  if (!seedTrack || !seedTrack.id) return;
  state.queueVibeLabel = 'Finding matching vibe...';
  updateQueueUI();

  try {
    const excludeIds = Array.from(new Set([seedTrack.id, ...playedQueueIds])).slice(-100);
    const params = new URLSearchParams({
      id: seedTrack.id,
      title: seedTrack.title || '',
      artist: seedTrack.artist || '',
      query: searchQuery || '',
      limit: '15',
      exclude: excludeIds.join(','),
      excludeTitles: seedTrack.title || ''
    });
    const res = await fetch(`/api/similar?${params.toString()}`);
    if (sessionId !== playbackSessionId) return;
    if (!res.ok) return;

    const data = await res.json();
    if (sessionId !== playbackSessionId) return;

    const built = dedupeQueueList([seedTrack, ...(data.tracks || [])], seedTrack);
    const similarTracks = built.slice(1);
    if (similarTracks.length > 0) {
      registerTracks(similarTracks);
      state.queue = built;
      state.queueIndex = 0;
      state.queueVibeLabel = data.vibeLabel || 'Similar Vibes';
      state.currentSourceLabel = `RADIO · ${(data.vibeLabel || 'SIMILAR VIBES').toUpperCase()}`;
      updateQueueUI();
      updateNowPlayingView();
      savePlaybackProgress(true);
      scheduleQueuePreload();
      showToast(`Queued ${similarTracks.length} ${state.queueVibeLabel} tracks next`);
      if (state.shuffleMode === 'smart') injectSmartShufflePicks(seedTrack, true);
      return;
    }
  } catch (e) {
    console.warn('Vibe queue fetch error:', e);
  }

  // Fallback if /api/similar yielded empty
  if (sessionId === playbackSessionId && state.queue.length <= 1) {
    state.queueVibeLabel = '';
    ensureUpcomingQueue(seedTrack);
  }
}

// Autoplay Queue Filler & Gapless Next-Track Pre-Warmer (Strict Zero-Duplicate + Vibe Aware!)
function ensureUpcomingQueue(seedTrack) {
  if (state.queueIndex < state.queue.length - 1) return Promise.resolve(true);
  if (autoplayFetchPromise) return autoplayFetchPromise;

  autoplayFetchPromise = (async () => {
    try {
      const existingIds = new Set(state.queue.map(t => t && t.id).filter(Boolean));
      if (seedTrack && seedTrack.id) existingIds.add(seedTrack.id);
      playedQueueIds.forEach(id => existingIds.add(id));
      const existingTitles = state.queue.map(t => t && t.title).filter(Boolean);
      if (seedTrack && seedTrack.title) existingTitles.push(seedTrack.title);

      let freshTracks = [];
      if (seedTrack) {
        try {
          const endpoint = state.shuffleMode === 'smart' ? '/api/smart-shuffle' : '/api/similar';
          const params = new URLSearchParams({
            id: seedTrack.id || '',
            title: seedTrack.title || '',
            artist: seedTrack.artist || '',
            query: state.lastSearchQuery || '',
            limit: '12',
            exclude: Array.from(existingIds).slice(-120).join(','),
            excludeTitles: existingTitles.slice(-45).join('||')
          });
          const res = await fetch(`${endpoint}?${params.toString()}`);
          if (res.ok) {
            const data = await res.json();
            freshTracks = (data.tracks || []).filter(t => {
              if (!t || !t.id || existingIds.has(t.id) || isTrackDisliked(t.id)) return false;
              if (existingTitles.some(prev => isSameSongTitleClient(prev, t.title))) return false;
              existingIds.add(t.id);
              if (t.title) existingTitles.push(t.title);
              return true;
            });
            if (state.shuffleMode === 'smart') {
              freshTracks = freshTracks.map(t => ({ ...t, smartPick: true }));
            }
            if (freshTracks.length > 0 && data.vibeLabel) {
              state.queueVibeLabel = state.shuffleMode === 'smart' ? `Smart · ${data.vibeLabel}` : data.vibeLabel;
            }
          }
        } catch (e) {}
      }

      if (freshTracks.length === 0) {
        const pool = [
          ...state.homeAllTracks,
          ...state.downloadedSongs,
          ...state.likedSongs,
          ...state.history,
          ...Array.from(trackRegistry.values())
        ];
        for (const t of pool) {
          if (!t || !t.id || existingIds.has(t.id) || isTrackDisliked(t.id)) continue;
          if (existingTitles.some(prev => isSameSongTitleClient(prev, t.title))) continue;
          existingIds.add(t.id);
          if (t.title) existingTitles.push(t.title);
          freshTracks.push(t);
          if (freshTracks.length >= 10) break;
        }
      }

      if (freshTracks.length > 0) {
        registerTracks(freshTracks);
        state.queue = dedupeQueueList([...state.queue, ...freshTracks], state.currentTrack);
        state.queueIndex = Math.max(0, state.queue.findIndex(t => t.id === (state.currentTrack && state.currentTrack.id)));
        updateQueueUI();
        updateNowPlayingView();
        return true;
      }
      return false;
    } finally {
      autoplayFetchPromise = null;
    }
  })();

  return autoplayFetchPromise;
}

async function prewarmNextTrack() {
  if (!state.currentTrack || state.repeatMode === 'one') return;

  if (state.queueIndex >= state.queue.length - 1 && state.repeatMode !== 'all') {
    await ensureUpcomingQueue(state.currentTrack);
  }

  const nextTrack = getNextUpcomingTrack();
  if (!nextTrack || !nextTrack.id || nextTrack.id === state.currentTrack.id || prewarmedTrackId === nextTrack.id) return;
  prewarmedTrackId = nextTrack.id;

  const qualityParam = encodeURIComponent(state.currentBitrate || 'auto');
  fetch(`/api/preload?ids=${encodeURIComponent(nextTrack.id)}&quality=${qualityParam}`, { cache: 'no-store' }).catch(() => {});
}

async function playNextTrack(fromEnded = false) {
  if (state.remoteTarget && !fromEnded) {
    sendRemoteCommand('next');
    return;
  }
  if (fromEnded && state.repeatMode === 'one' && state.currentTrack) {
    lastValidPlaybackTime = 0;
    streamRecoveryAttempts = 0;
    commitSeek(0);
    return;
  }

  if (state.shuffleMode === 'smart') {
    const remainingAhead = state.queue.length - 1 - state.queueIndex;
    if (remainingAhead < 2 && state.currentTrack) {
      await injectSmartShufflePicks(state.currentTrack, true);
    }
    if (state.queueIndex < state.queue.length - 1) {
      state.queueIndex++;
      playTrack(state.queue[state.queueIndex]);
      return;
    }
  }

  if (state.shuffleMode === 'shuffle') {
    const unplayedIndices = [];
    for (let i = 0; i < state.queue.length; i++) {
      if (i !== state.queueIndex && state.queue[i] && !playedQueueIds.has(state.queue[i].id)) {
        unplayedIndices.push(i);
      }
    }
    if (unplayedIndices.length === 0 && state.currentTrack) {
      await ensureUpcomingQueue(state.currentTrack);
      for (let i = 0; i < state.queue.length; i++) {
        if (i !== state.queueIndex && state.queue[i] && !playedQueueIds.has(state.queue[i].id)) {
          unplayedIndices.push(i);
        }
      }
    }
    if (unplayedIndices.length > 0) {
      const nextIdx = unplayedIndices[Math.floor(Math.random() * unplayedIndices.length)];
      state.queueIndex = nextIdx;
      playTrack(state.queue[nextIdx]);
      return;
    }
  }

  if (state.queueIndex < state.queue.length - 1) {
    state.queueIndex++;
    playTrack(state.queue[state.queueIndex]);
    return;
  }

  if (state.repeatMode === 'all' && state.queue.length > 0) {
    state.queueIndex = 0;
    playTrack(state.queue[0]);
    return;
  }

  const added = await ensureUpcomingQueue(state.currentTrack);
  if (added && state.queueIndex < state.queue.length - 1) {
    state.queueIndex++;
    playTrack(state.queue[state.queueIndex]);
  } else if (state.queue.length > 1) {
    state.queueIndex = 0;
    playTrack(state.queue[0]);
  }
}

function playPrevTrack() {
  if (state.remoteTarget) {
    sendRemoteCommand('prev');
    return;
  }
  if (getCurrentPlaybackTime() > 3) {
    commitSeek(0);
    return;
  }
  if (state.queueIndex > 0) {
    state.queueIndex--;
    playTrack(state.queue[state.queueIndex]);
  } else if (state.queue.length > 0) {
    commitSeek(0);
  }
}

// Audio Element Events (Bound to BOTH primary & standby audio elements for zero-gap HQ crossfade swaps!)
function bindPrimaryAudioEvents(el) {
  el.addEventListener('playing', () => {
    if (el !== audio) return;
    isSwitchingTrack = false;
    clearTimeout(stallWatchdogTimer);
    showBufferingState(false);
    state.isPlaying = true;
    updatePlayPauseUI(true);
    syncNativeLyricsClock(true);
    // Once current track is actively playing smoothly, sequentially preload upcoming tracks without competing for startup bandwidth!
    scheduleQueuePreload();
  });

  el.addEventListener('waiting', () => {
    if (el !== audio) return;
    showBufferingState(true);
    syncNativeLyricsClock(true);
    // Stall Watchdog: if stream stalls for > 4.5s while playing, auto-recover seamlessly so music never stops!
    clearTimeout(stallWatchdogTimer);
    const sid = playbackSessionId;
    const posAtStall = getCurrentPlaybackTime();
    stallWatchdogTimer = setTimeout(() => {
      if (el !== audio || sid !== playbackSessionId || !state.isPlaying || audio.paused) return;
      if (Math.abs(getCurrentPlaybackTime() - posAtStall) < 0.2 && streamRecoveryAttempts < 4) {
        streamRecoveryAttempts++;
        console.warn(`[Playback Watchdog] Recovering stalled playback at ${posAtStall.toFixed(1)}s (${streamRecoveryAttempts}/4)...`);
        recoverPlaybackAt(posAtStall);
      }
    }, 4500);
  });

  el.addEventListener('canplay', () => {
    if (el !== audio) return;
    clearTimeout(stallWatchdogTimer);
    showBufferingState(false);
  });

  el.addEventListener('seeked', () => {
    if (el !== audio) return;
    syncNativeLyricsClock(true);
  });

  el.addEventListener('timeupdate', () => {
    if (el !== audio) return;
    if (isScrubberDragging) return;
    const current = getCurrentPlaybackTime();
    const total = getTrackDuration();

    if (current > 0.5) lastValidPlaybackTime = current;

    if (currentTimeLabel) currentTimeLabel.textContent = formatDuration(current);
    if (npCurrentTime) npCurrentTime.textContent = formatDuration(current);

    if (total > 0) {
      const durStr = formatDuration(total);
      if (totalTimeLabel) totalTimeLabel.textContent = durStr;
      if (npTotalTime) npTotalTime.textContent = durStr;

      const pct = Math.min(100, Math.max(0, (current / total) * 100));
      if (progressFill) progressFill.style.width = `${pct}%`;
      if (progressThumb) progressThumb.style.left = `${pct}%`;
      if (npProgressFill) npProgressFill.style.width = `${pct}%`;
      if (npProgressThumb) npProgressThumb.style.left = `${pct}%`;

      if (state.isPlaying && total > 20 && (total - current) <= 25) {
        prewarmNextTrack();
      }
    }

    updateSyncedLyricLine(current);
    syncNativeLyricsClock(false);
    savePlaybackProgress(false);
  });

  el.addEventListener('progress', () => {
    if (el !== audio) return;
    const total = getTrackDuration();
    if (audio.buffered.length > 0 && total > 0) {
      try {
        const bufferedEnd = streamTimeOffset + audio.buffered.end(audio.buffered.length - 1);
        const pct = Math.min(100, Math.max(0, (bufferedEnd / total) * 100));
        if (progressBuffer) progressBuffer.style.width = `${pct}%`;
        if (npProgressBuffer) npProgressBuffer.style.width = `${pct}%`;
      } catch (e) {}
    }
  });

  el.addEventListener('ended', () => {
    if (el !== audio) return;
    clearTimeout(stallWatchdogTimer);
    const current = Math.max(getCurrentPlaybackTime(), lastValidPlaybackTime || 0);
    const actualAudioDur = Number.isFinite(audio.duration) && audio.duration > 0 ? (streamTimeOffset + audio.duration) : 0;
    const metadataDur = (state.currentTrack && typeof state.currentTrack.duration === 'number') ? state.currentTrack.duration : 0;

    const reachedNaturalEnd = actualAudioDur > 0 && current >= actualAudioDur - 2.5 &&
      (metadataDur === 0 || actualAudioDur >= metadataDur - 15);

    if (!reachedNaturalEnd && state.currentTrack && metadataDur > 40 && current > 3 && current < metadataDur - 15 && streamRecoveryAttempts < 4) {
      streamRecoveryAttempts++;
      console.warn(`[Playback Guard] Stream ended early at ${current.toFixed(1)}s / ${metadataDur.toFixed(1)}s. Recovering (${streamRecoveryAttempts}/4)...`);
      recoverPlaybackAt(current);
      return;
    }

    state.isPlaying = false;
    syncNativeLyricsClock(true);
    playNextTrack(true);
  });

  el.addEventListener('error', () => {
    if (el !== audio) return;
    if (!state.currentTrack || !audio.src) return;
    const resumeAt = Math.max(getCurrentPlaybackTime(), lastValidPlaybackTime || 0);
    console.warn(`[Playback Guard] Audio error at ${resumeAt.toFixed(1)}s:`, audio.error && audio.error.message);

    if (streamRecoveryAttempts < 4) {
      streamRecoveryAttempts++;
      recoverPlaybackAt(resumeAt);
    } else {
      showBufferingState(false);
      showToast('Playback interrupted — click Play to retry');
    }
  });

  el.addEventListener('play', () => {
    if (el !== audio) return;
    state.isPlaying = true;
    updatePlayPauseUI(true);
    syncNativeLyricsClock(true);
    syncHostPlaybackToRemote(true);
  });

  el.addEventListener('pause', () => {
    if (el !== audio) return;
    clearTimeout(stallWatchdogTimer);
    state.isPlaying = false;
    updatePlayPauseUI(false);
    syncNativeLyricsClock(true);
    syncHostPlaybackToRemote(true);
  });
}

bindPrimaryAudioEvents(audio);
bindPrimaryAudioEvents(standbyAudio);

// Transport & Action Button Bindings (Mini-Player + Now Playing + Full Preview)
if (mainPlayPauseBtn) mainPlayPauseBtn.addEventListener('click', togglePlayPause);
if (nextTrackBtn) nextTrackBtn.addEventListener('click', () => playNextTrack(false));
if (prevTrackBtn) prevTrackBtn.addEventListener('click', playPrevTrack);

if (npPlayPauseBtn) npPlayPauseBtn.addEventListener('click', togglePlayPause);
if (npNextBtn) npNextBtn.addEventListener('click', () => playNextTrack(false));
if (npPrevBtn) npPrevBtn.addEventListener('click', playPrevTrack);
if (npLikeBtn) npLikeBtn.addEventListener('click', () => { if (state.currentTrack) toggleLike(state.currentTrack); });
if (npDownloadBtn) npDownloadBtn.addEventListener('click', () => { if (state.currentTrack) downloadSong(state.currentTrack); });

if (playerLikeBtn) playerLikeBtn.addEventListener('click', () => { if (state.currentTrack) toggleLike(state.currentTrack); });
if (playerDownloadBtn) playerDownloadBtn.addEventListener('click', () => { if (state.currentTrack) downloadSong(state.currentTrack); });

if (npUpNextCard) {
  npUpNextCard.addEventListener('click', () => playNextTrack(false));
}
if (npUpNextPlayBtn) {
  npUpNextPlayBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    playNextTrack(false);
  });
}

if (shuffleBtn) {
  shuffleBtn.addEventListener('click', () => {
    if (state.shuffleMode === 'off') {
      state.shuffleMode = 'shuffle';
      shuffleBtn.classList.add('active');
      if (smartShuffleBadge) smartShuffleBadge.style.display = 'none';
      showToast('Shuffle: On');
    } else if (state.shuffleMode === 'shuffle') {
      state.shuffleMode = 'smart';
      shuffleBtn.classList.add('active');
      if (smartShuffleBadge) smartShuffleBadge.style.display = 'flex';
      showToast('Smart Shuffle ✨ · Matching your vibe...');
      if (state.currentTrack) {
        injectSmartShufflePicks(state.currentTrack, false);
      }
    } else {
      state.shuffleMode = 'off';
      shuffleBtn.classList.remove('active');
      if (smartShuffleBadge) smartShuffleBadge.style.display = 'none';
      // Strip unplayed smart-pick injections when disabling Smart Shuffle
      if (state.currentTrack) {
        const before = state.queue.slice(0, state.queueIndex + 1);
        const upcoming = state.queue.slice(state.queueIndex + 1).filter(t => t && !t.smartPick);
        state.queue = dedupeQueueList([...before, ...upcoming], state.currentTrack);
        state.queueIndex = Math.max(0, state.queue.findIndex(t => t.id === state.currentTrack.id));
        updateQueueUI();
      }
      showToast('Shuffle: Off');
    }
  });
}

if (repeatBtn) {
  repeatBtn.addEventListener('click', () => {
    if (state.repeatMode === 'off') {
      state.repeatMode = 'all';
      repeatBtn.classList.add('active');
      if (repeatOneBadge) repeatOneBadge.style.display = 'none';
      showToast('Repeat: All');
    } else if (state.repeatMode === 'all') {
      state.repeatMode = 'one';
      repeatBtn.classList.add('active');
      if (repeatOneBadge) repeatOneBadge.style.display = 'flex';
      showToast('Repeat: One Track');
    } else {
      state.repeatMode = 'off';
      repeatBtn.classList.remove('active');
      if (repeatOneBadge) repeatOneBadge.style.display = 'none';
      showToast('Repeat: Off');
    }
  });
}

// =============================================================================
// Universal Scrubber Engine (Mini-Player, Now Playing, Full Preview)
// =============================================================================
let isScrubberDragging = false;
let pendingSeekTime = null;

function updateScrubberVisuals(pct, seekTime) {
  const pctStr = `${Math.min(100, Math.max(0, pct * 100))}%`;
  const timeStr = formatDuration(seekTime);

  if (progressFill) progressFill.style.width = pctStr;
  if (progressThumb) progressThumb.style.left = pctStr;
  if (npProgressFill) npProgressFill.style.width = pctStr;
  if (npProgressThumb) npProgressThumb.style.left = pctStr;

  if (currentTimeLabel) currentTimeLabel.textContent = timeStr;
  if (npCurrentTime) npCurrentTime.textContent = timeStr;
}

function commitSeek(seekTime) {
  if (!Number.isFinite(seekTime)) return;
  if (state.remoteTarget) {
    sendRemoteCommand('seek', { value: Math.max(0, Math.floor(seekTime)) });
    return;
  }
  if (!state.currentTrack) return;
  const total = getTrackDuration();
  const target = Math.max(0, Math.min(seekTime, total > 1 ? total - 0.5 : total));
  lastValidPlaybackTime = target;

  if (total > 0) {
    updateScrubberVisuals(target / total, target);
  }

  // Case 1: Restored track not yet loaded
  if (!audio.src || audio.src === window.location.href || audio.readyState === 0) {
    playTrack(state.currentTrack, state.queue.length > 0 ? state.queue : null, {
      startAtSeconds: target,
      skipHistory: true
    });
    return;
  }

  // Case 2: Target inside locally seekable range
  let maxLocalSeekable = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
  if (audio.seekable && audio.seekable.length > 0) {
    try {
      const sEnd = audio.seekable.end(audio.seekable.length - 1);
      if (Number.isFinite(sEnd) && sEnd > 0) maxLocalSeekable = sEnd;
    } catch (e) {}
  }

  const localTarget = target - streamTimeOffset;
  const isLocallyCached = ['file', 'offline-download', 'disk-cache', 'hq-cached', 'hq-upgraded'].includes(state.currentPlaybackSource) || currentStreamMode === 'file';
  const fullAudioDur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
  const canSeekLocally = isLocallyCached || isAndroidRuntime() || (localTarget >= 0 && localTarget <= Math.max(maxLocalSeekable, fullAudioDur));

  if (canSeekLocally && localTarget >= 0) {
    try {
      audio.currentTime = Math.max(0, localTarget);
      if (audio.paused) audio.play().catch(() => {});
      syncNativeLyricsClock(true);
      savePlaybackProgress(true);
      return;
    } catch (err) {
      console.warn('Local seek fallback:', err);
    }
  }

  // Case 3: Remote server-side IPv4 HLS seek to any timestamp (macOS HLS mode)
  const sessionId = ++playbackSessionId;
  const qualityParam = encodeURIComponent(state.currentBitrate || 'low');
  const seekSec = Math.floor(target);
  showBufferingState(true);
  currentStreamMode = 'hls';
  const seekUrl = seekSec > 0
    ? `/api/hls/${state.currentTrack.id}/${qualityParam}/t${seekSec}/playlist.m3u8`
    : `/api/hls/${state.currentTrack.id}/${qualityParam}/playlist.m3u8`;
  loadAndPlayUrl(seekUrl, sessionId, seekSec, seekSec);
  syncNativeLyricsClock(true);
  savePlaybackProgress(true);
}

function getPointerClientX(e) {
  if (e.touches && e.touches.length > 0) return e.touches[0].clientX;
  if (e.changedTouches && e.changedTouches.length > 0) return e.changedTouches[0].clientX;
  return e.clientX;
}

function getPointerClientY(e) {
  if (e.touches && e.touches.length > 0) return e.touches[0].clientY;
  if (e.changedTouches && e.changedTouches.length > 0) return e.changedTouches[0].clientY;
  return e.clientY;
}

function bindScrubber(wrapperEl) {
  if (!wrapperEl) return;

  const computeFromEvent = (e) => {
    const rect = wrapperEl.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const clientX = getPointerClientX(e);
    if (!Number.isFinite(clientX)) return null;
    const clickX = Math.max(0, Math.min(clientX - rect.left, rect.width));
    const pct = clickX / rect.width;
    const total = getTrackDuration();
    return { pct, seekTime: total > 0 ? pct * total : 0 };
  };

  const startDrag = (e, isTouch) => {
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    isScrubberDragging = true;
    wrapperEl.classList.add('dragging');
    const calc = computeFromEvent(e);
    if (calc) {
      pendingSeekTime = calc.seekTime;
      updateScrubberVisuals(calc.pct, calc.seekTime);
    }

    const onMove = (moveEvt) => {
      if (!isScrubberDragging) return;
      if (isTouch && moveEvt.cancelable) moveEvt.preventDefault();
      const moveCalc = computeFromEvent(moveEvt);
      if (moveCalc) {
        pendingSeekTime = moveCalc.seekTime;
        updateScrubberVisuals(moveCalc.pct, moveCalc.seekTime);
      }
    };

    const onEnd = () => {
      isScrubberDragging = false;
      wrapperEl.classList.remove('dragging');
      if (isTouch) {
        window.removeEventListener('touchmove', onMove);
        window.removeEventListener('touchend', onEnd);
        window.removeEventListener('touchcancel', onEnd);
      } else {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onEnd);
      }
      if (pendingSeekTime !== null) {
        const target = pendingSeekTime;
        pendingSeekTime = null;
        commitSeek(target);
      }
    };

    if (isTouch) {
      window.addEventListener('touchmove', onMove, { passive: false });
      window.addEventListener('touchend', onEnd);
      window.addEventListener('touchcancel', onEnd);
    } else {
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onEnd);
    }
  };

  wrapperEl.addEventListener('mousedown', (e) => startDrag(e, false));
  wrapperEl.addEventListener('touchstart', (e) => startDrag(e, true), { passive: false });
}

bindScrubber(progressSliderWrapper);
bindScrubber(npProgressSliderWrapper);

// =============================================================================
// Volume Control (Click + Smooth Drag)
// =============================================================================
function setVolume(val, fromRemote = false) {
  val = Math.max(0, Math.min(1, val));
  state.volume = val;
  if (state.remoteTarget && !fromRemote) {
    sendRemoteCommand('volume', { value: val });
  } else {
    audio.volume = val;
    if (shortVideoEl) shortVideoEl.volume = val;
  }

  if (val === 0) {
    state.isMuted = true;
    if (volumeHighIcon) volumeHighIcon.style.display = 'none';
    if (volumeMutedIcon) volumeMutedIcon.style.display = 'block';
  } else {
    state.isMuted = false;
    if (volumeHighIcon) volumeHighIcon.style.display = 'block';
    if (volumeMutedIcon) volumeMutedIcon.style.display = 'none';
  }

  if (volumeFill) {
    volumeFill.style.height = `${val * 100}%`;
    volumeFill.style.width = '100%';
  }
  if (volumeThumb) volumeThumb.style.bottom = `${val * 100}%`;
  if (volumePctLabel) volumePctLabel.textContent = `${Math.round(val * 100)}%`;
  try { localStorage.setItem('spotytube_volume', String(val)); } catch (e) {}
}

if (volumeMuteBtn) {
  volumeMuteBtn.addEventListener('click', () => {
    if (state.isMuted || state.volume === 0) {
      setVolume(state.previousVolume || 0.8);
    } else {
      state.previousVolume = state.volume;
      setVolume(0);
    }
  });
}

if (volumeControlGroup) {
  volumeControlGroup.addEventListener('wheel', (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.06 : -0.06;
    setVolume((state.volume || 0) + delta);
  }, { passive: false });
}

if (volumeSliderWrapper) {
  const applyVolEvent = (e) => {
    const rect = volumeSliderWrapper.getBoundingClientRect();
    if (rect.height <= 0) return;
    const clientY = getPointerClientY(e);
    if (!Number.isFinite(clientY)) return;
    const pct = Math.max(0, Math.min(1, (rect.bottom - clientY) / rect.height));
    setVolume(pct);
  };

  const startVolDrag = (e, isTouch) => {
    if (e.cancelable) e.preventDefault();
    volumeSliderWrapper.classList.add('dragging');
    if (volumeControlGroup) volumeControlGroup.classList.add('dragging');
    applyVolEvent(e);

    const onMove = (ev) => {
      if (isTouch && ev.cancelable) ev.preventDefault();
      applyVolEvent(ev);
    };
    const onUp = () => {
      volumeSliderWrapper.classList.remove('dragging');
      if (volumeControlGroup) volumeControlGroup.classList.remove('dragging');
      if (isTouch) {
        window.removeEventListener('touchmove', onMove);
        window.removeEventListener('touchend', onUp);
        window.removeEventListener('touchcancel', onUp);
      } else {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      }
    };
    if (isTouch) {
      window.addEventListener('touchmove', onMove, { passive: false });
      window.addEventListener('touchend', onUp);
      window.addEventListener('touchcancel', onUp);
    } else {
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    }
  };

  volumeSliderWrapper.addEventListener('mousedown', (e) => startVolDrag(e, false));
  volumeSliderWrapper.addEventListener('touchstart', (e) => startVolDrag(e, true), { passive: false });
}

// =============================================================================
// Synced Lyrics (Integrated cleanly into Now Playing & Native Playful Stage)
// =============================================================================
async function fetchTrackLyrics(track) {
  if (!track || !track.id) return;
  const targetTrackId = track.id;
  const artwork = track.thumbnail || `https://i.ytimg.com/vi/${track.id}/hqdefault.jpg`;
  const dur = Math.round(track.duration || 0);

  state.lyrics = { trackId: targetTrackId, found: false, loaded: false, synced: false, lines: [], rawSynced: null, plain: null };

  // IMMEDIATELY tell Playful Lyrics Stage that a new song started so previous song's lyrics & cover reset right away!
  postPlayfulLyricsMessage({
    action: 'track',
    trackId: targetTrackId,
    title: track.title || '',
    artist: track.artist || '',
    artwork,
    duration: dur || 210,
    syncedLyrics: '',
    plainLyrics: '',
    lyricsLoaded: false,
    position: 0,
    isPlaying: isSongActivelyPlaying()
  });

  try {
    const res = await fetch(`/api/lyrics?id=${encodeURIComponent(targetTrackId)}&title=${encodeURIComponent(track.title)}&artist=${encodeURIComponent(track.artist || '')}&duration=${dur}`, { cache: 'no-store' });
    const data = await res.json();
    // Stale fetch guard: ignore if user already switched to another song!
    if (!state.currentTrack || state.currentTrack.id !== targetTrackId) return;
    state.lyrics.loaded = true;
    if (data.found) {
      state.lyrics.found = true;
      if (data.syncedLyrics) {
        state.lyrics.synced = true;
        state.lyrics.rawSynced = data.syncedLyrics;
        state.lyrics.lines = parseLrc(data.syncedLyrics);
      } else if (data.plainLyrics) {
        state.lyrics.plain = data.plainLyrics;
      }
    }
  } catch (err) {
    if (!state.currentTrack || state.currentTrack.id !== targetTrackId) return;
    state.lyrics.loaded = true;
  }

  // Final guard before pushing to native Playful Lyrics Stage
  if (!state.currentTrack || state.currentTrack.id !== targetTrackId) return;
  postPlayfulLyricsMessage({
    action: 'track',
    trackId: targetTrackId,
    title: track.title || '',
    artist: track.artist || '',
    artwork,
    duration: getTrackDuration() || dur || 210,
    syncedLyrics: state.lyrics.rawSynced || '',
    plainLyrics: state.lyrics.plain || '',
    lyricsLoaded: true,
    position: getCurrentPlaybackTime(),
    isPlaying: isSongActivelyPlaying()
  });
  syncNativeLyricsClock(true);

  if ((state.lyricsOpen && state.activeView === 'now-playing') || (lyricsDrawer && lyricsDrawer.classList.contains('open'))) {
    renderLyricsView();
  }
}

function parseLrc(lrcText) {
  const result = [];
  const regex = /^\[(\d{2}):(\d{2}(?:\.\d+)?)\](.*)/;
  for (const line of lrcText.split('\n')) {
    const match = line.trim().match(regex);
    if (match) {
      const time = parseInt(match[1], 10) * 60 + parseFloat(match[2]);
      const text = match[3].trim();
      if (text) result.push({ time, text });
    }
  }
  return result;
}

function setLyricsPanelOpen(open) {
  state.lyricsOpen = Boolean(open);
  if (npControlsPanel) npControlsPanel.style.display = state.lyricsOpen ? 'none' : 'block';
  if (npLyricsPanel) npLyricsPanel.style.display = state.lyricsOpen ? 'flex' : 'none';
  if (npLyricsToggleBtn) npLyricsToggleBtn.classList.toggle('active', state.lyricsOpen);
  if (state.lyricsOpen) renderLyricsView();
}

function toggleLyricsDrawer() {
  if (state.activeView === 'now-playing') {
    setLyricsPanelOpen(!state.lyricsOpen);
    return;
  }
  if (!lyricsDrawer) return;
  if (queueDrawer) {
    queueDrawer.classList.remove('open');
    if (toggleQueueBtn) toggleQueueBtn.classList.remove('active');
  }
  const willOpen = !lyricsDrawer.classList.contains('open');
  lyricsDrawer.classList.toggle('open', willOpen);
  if (playerLyricsBtn) playerLyricsBtn.classList.toggle('active', willOpen);
  if (willOpen) {
    if (state.currentTrack && state.lyrics.trackId !== state.currentTrack.id) {
      fetchTrackLyrics(state.currentTrack);
    }
    renderLyricsView();
  }
}

function renderLyricsInto(statusEl, listEl) {
  if (!statusEl || !listEl) return;
  if (!state.currentTrack) {
    statusEl.textContent = 'Play a song to read lyrics.';
    listEl.innerHTML = '';
    return;
  }
  if (!state.lyrics.found) {
    statusEl.textContent = 'No lyrics found for this track yet.';
    listEl.innerHTML = '';
    return;
  }
  statusEl.textContent = '';

  if (state.lyrics.synced && state.lyrics.lines.length > 0) {
    listEl.innerHTML = state.lyrics.lines.map((item, idx) => `
      <div class="lyric-line" data-time="${item.time}" data-idx="${idx}">${escapeHtml(item.text)}</div>
    `).join('');
    listEl.querySelectorAll('.lyric-line').forEach(el => {
      el.addEventListener('click', () => commitSeek(parseFloat(el.dataset.time)));
    });
  } else if (state.lyrics.plain) {
    listEl.innerHTML = state.lyrics.plain.split('\n').map(line => `
      <div class="lyric-line">${line ? escapeHtml(line) : '&nbsp;'}</div>
    `).join('');
  }
}

function renderLyricsView() {
  if (drawerLyricsTrack) {
    drawerLyricsTrack.textContent = state.currentTrack
      ? `${state.currentTrack.title}${state.currentTrack.artist ? ' · ' + state.currentTrack.artist : ''}`
      : 'No track playing';
  }
  renderLyricsInto(lyricsLoadingMsg, lyricsLinesContainer);
  renderLyricsInto(drawerLyricsStatus, drawerLyricsBody);
}

function updateSyncedLyricLine(currentTime) {
  const drawerOpen = Boolean(lyricsDrawer && lyricsDrawer.classList.contains('open'));
  const npOpen = Boolean(state.lyricsOpen && state.activeView === 'now-playing');
  if ((!npOpen && !drawerOpen) || !state.lyrics.synced || state.lyrics.lines.length === 0) return;

  const lines = state.lyrics.lines;
  let activeIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (currentTime >= lines[i].time) activeIdx = i;
    else break;
  }
  if (activeIdx === -1) return;

  [npOpen ? lyricsLinesContainer : null, drawerOpen ? drawerLyricsBody : null].forEach(container => {
    if (!container) return;
    container.querySelectorAll('.lyric-line').forEach((el, idx) => {
      if (idx === activeIdx) {
        if (!el.classList.contains('active')) {
          el.classList.add('active');
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      } else {
        el.classList.remove('active');
      }
    });
  });
}

if (npLyricsToggleBtn) npLyricsToggleBtn.addEventListener('click', () => setLyricsPanelOpen(!state.lyricsOpen));
if (closeNpLyricsBtn) closeNpLyricsBtn.addEventListener('click', () => setLyricsPanelOpen(false));
if (playerLyricsBtn) playerLyricsBtn.addEventListener('click', toggleLyricsDrawer);
if (topLyricsBtn) topLyricsBtn.addEventListener('click', toggleLyricsDrawer);
if (closeLyricsDrawerBtn) {
  closeLyricsDrawerBtn.addEventListener('click', () => {
    if (lyricsDrawer) lyricsDrawer.classList.remove('open');
    if (playerLyricsBtn) playerLyricsBtn.classList.remove('active');
  });
}

// =============================================================================
// Play Queue Drawer
// =============================================================================
function updateQueueUI() {
  if (state.currentTrack) {
    if (queueNowPlayingCover) queueNowPlayingCover.style.backgroundImage = `url('${getSafeThumb(state.currentTrack)}')`;
    if (queueNowPlayingTitle) queueNowPlayingTitle.textContent = state.currentTrack.title;
    if (queueNowPlayingArtist) queueNowPlayingArtist.textContent = state.currentTrack.artist || 'YouTube Audio';
  }
  if (queueNextUpLabel) {
    queueNextUpLabel.textContent = state.queueVibeLabel ? `NEXT UP · ${state.queueVibeLabel.toUpperCase()}` : 'NEXT UP';
  }
  if (!queueList) return;

  const nextTracks = state.queue.slice(state.queueIndex + 1);
  if (nextTracks.length === 0) {
    queueList.innerHTML = '<div class="setting-sub" style="padding: 8px 0;">Autoplay will queue similar songs next.</div>';
    return;
  }

  queueList.innerHTML = nextTracks.map((t, idx) => `
    <div class="queue-item" data-id="${escapeHtml(t.id)}" data-idx="${state.queueIndex + 1 + idx}">
      <div class="queue-cover-box" style="background-image: url('${escapeHtml(getSafeThumb(t, idx))}');"></div>
      <div class="queue-item-info">
        <span class="queue-item-title">${escapeHtml(t.title)}${t.smartPick ? '<span class="smart-pick-pill">✦ Smart</span>' : ''}</span>
        <span class="queue-item-artist">${escapeHtml(t.artist || '')}</span>
      </div>
    </div>
  `).join('');

  queueList.querySelectorAll('.queue-item').forEach(item => {
    const idx = parseInt(item.dataset.idx, 10);
    item.addEventListener('click', () => {
      state.queueIndex = idx;
      playTrack(state.queue[idx]);
    });
  });
}

function toggleQueueDrawer() {
  if (!queueDrawer) return;
  if (lyricsDrawer) {
    lyricsDrawer.classList.remove('open');
    if (playerLyricsBtn) playerLyricsBtn.classList.remove('active');
  }
  queueDrawer.classList.toggle('open');
  if (toggleQueueBtn) toggleQueueBtn.classList.toggle('active', queueDrawer.classList.contains('open'));
  updateQueueUI();
}

if (toggleQueueBtn) toggleQueueBtn.addEventListener('click', toggleQueueDrawer);
if (npQueueBtn) npQueueBtn.addEventListener('click', toggleQueueDrawer);
if (closeQueueBtn) {
  closeQueueBtn.addEventListener('click', () => {
    if (queueDrawer) queueDrawer.classList.remove('open');
    if (toggleQueueBtn) toggleQueueBtn.classList.remove('active');
  });
}
if (clearQueueBtn) {
  clearQueueBtn.addEventListener('click', () => {
    if (state.currentTrack) {
      state.queue = [state.currentTrack];
      state.queueIndex = 0;
    } else {
      state.queue = [];
      state.queueIndex = -1;
    }
    updateQueueUI();
    updateNowPlayingView();
    showToast('Queue cleared');
  });
}

// =============================================================================
// Settings View, Account Sync & Quality Controls
// =============================================================================
async function loadSettingsInfo() {
  if (settingDownloadsCount) settingDownloadsCount.textContent = `${state.downloadedSongs.length} songs`;
  try {
    const res = await fetch('/api/cache');
    const data = await res.json();
    const count = data.filesCount ?? data.count ?? 0;
    const mb = data.sizeMb ?? (Math.round(((data.size || data.totalBytes || 0) / (1024 * 1024)) * 10) / 10);
    if (settingCacheSize) settingCacheSize.textContent = `${count} cached items (${mb} MB)`;
  } catch (e) {}

  try {
    const accRes = await fetch('/api/account');
    const acc = await accRes.json();
    renderAccountCard(acc);
  } catch (e) {}
}

function renderAccountCard(acc) {
  if (!acc || !acc.connected) {
    if (ytChannelName) ytChannelName.textContent = 'YouTube Account';
    if (ytChannelHandle) ytChannelHandle.textContent = 'Sync @handle for playlists & taste';
    if (ytUserAvatarImg) ytUserAvatarImg.style.display = 'none';
    if (ytDefaultAvatarSvg) ytDefaultAvatarSvg.style.display = 'block';
    if (ytDisconnectBtn) ytDisconnectBtn.style.display = 'none';
    if (ytConnectSection) ytConnectSection.style.display = 'flex';
  } else {
    if (ytChannelName) ytChannelName.textContent = acc.channelName || 'YouTube Connected';
    if (ytChannelHandle) ytChannelHandle.textContent = acc.channelHandle || '';
    if (ytUserAvatarImg && acc.avatar) {
      ytUserAvatarImg.onerror = () => {
        ytUserAvatarImg.style.display = 'none';
        if (ytDefaultAvatarSvg) ytDefaultAvatarSvg.style.display = 'block';
      };
      ytUserAvatarImg.src = acc.avatar;
      ytUserAvatarImg.style.display = 'block';
      if (ytDefaultAvatarSvg) ytDefaultAvatarSvg.style.display = 'none';
    }
    if (ytDisconnectBtn) ytDisconnectBtn.style.display = 'inline-flex';
    if (ytConnectSection) ytConnectSection.style.display = 'none';
  }

  if (favArtistsInput && acc && acc.preferences && Array.isArray(acc.preferences.favoriteArtists)) {
    favArtistsInput.value = acc.preferences.favoriteArtists.join(', ');
  }
}

if (ytConnectBtn) {
  ytConnectBtn.addEventListener('click', async () => {
    const handle = ytHandleInput ? ytHandleInput.value.trim() : '';
    if (!handle) return showToast('Enter a YouTube handle first');
    showToast('Connecting YouTube profile...');
    try {
      const res = await fetch('/api/account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handle })
      });
      const data = await res.json();
      if (data.success) {
        renderAccountCard(data.account);
        showToast(`Connected YouTube: ${data.account.channelName}`);
      } else {
        showToast(data.error || 'Could not connect YouTube');
      }
    } catch (e) {
      showToast('Failed to connect YouTube');
    }
  });
}

if (ytDisconnectBtn) {
  ytDisconnectBtn.addEventListener('click', async () => {
    try {
      const res = await fetch('/api/account', { method: 'DELETE' });
      const data = await res.json();
      renderAccountCard(data.account);
      showToast('Disconnected YouTube account');
    } catch (e) {}
  });
}

if (savePreferencesBtn) {
  savePreferencesBtn.addEventListener('click', async () => {
    const artists = (favArtistsInput ? favArtistsInput.value : '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    try {
      await fetch('/api/account/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ favoriteArtists: artists })
      });
      showToast('Saved music taste profile');
      loadHomeRecommendations('made_for_you');
    } catch (e) {
      showToast('Failed to save preferences');
    }
  });
}

if (clearCacheBtnAction) {
  clearCacheBtnAction.addEventListener('click', async () => {
    try {
      const res = await fetch('/api/clear-cache', { method: 'POST' });
      const data = await res.json();
      showToast(`Cleared ${data.removedCount || 0} cached audio items`);
      loadSettingsInfo();
    } catch (e) {
      showToast('Failed to clear cache');
    }
  });
}

if (autoDownloadLikedCheckbox) {
  autoDownloadLikedCheckbox.addEventListener('change', (e) => {
    state.autoDownloadLiked = e.target.checked;
    try { localStorage.setItem('spotytube_auto_download', state.autoDownloadLiked ? '1' : '0'); } catch (err) {}
    fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoDownloadLiked: state.autoDownloadLiked })
    }).catch(() => {});
    showToast(state.autoDownloadLiked ? 'Auto-download Favourites enabled' : 'Auto-download Favourites disabled');
  });
}

if (audioBitrateSelect) {
  audioBitrateSelect.addEventListener('change', (e) => {
    const newQuality = e.target.value;
    state.currentBitrate = newQuality;
    try { localStorage.setItem('spotytube_quality', newQuality); } catch (err) {}
    fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bitrate: newQuality })
    }).catch(() => {});

    const labelMap = {
      auto: 'Adaptive (Fast Start → High)',
      low: 'Data Saver (64 kbps)',
      '128k': 'Fast Start → 128 kbps',
      '192k': 'Fast Start → 192 kbps',
      '320k': 'Fast Start → 320 kbps'
    };
    showToast(`Streaming quality set to ${labelMap[newQuality] || newQuality}`);
    updateNowPlayingView();

    if (state.currentTrack && state.isPlaying) {
      const resumeAt = Math.max(0, Math.floor(getCurrentPlaybackTime() || lastValidPlaybackTime || 0));
      playTrack(state.currentTrack, null, {
        startAtSeconds: resumeAt,
        forceQuality: true,
        skipHistory: true
      });
    }
  });
}

// =============================================================================
// Listening History
// =============================================================================
async function recordTrackHistory(track) {
  state.history = state.history.filter(t => t.id !== track.id);
  state.history.unshift({ ...track, playedAt: Date.now() });
  if (state.history.length > 50) state.history.pop();
  try { localStorage.setItem('spotytube_history', JSON.stringify(state.history)); } catch (e) {}
  renderRecentlyPlayedGrids();

  try {
    await fetch('/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(track)
    });
  } catch (e) {}
}

// =============================================================================
// macOS Keyboard Shortcuts & MediaSession
// =============================================================================
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') {
    if (e.key === 'Escape') e.target.blur();
    return;
  }

  if (e.code === 'Space') {
    e.preventDefault();
    togglePlayPause();
    return;
  }

  if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'f')) {
    e.preventDefault();
    switchView('search');
    if (globalSearchInput) globalSearchInput.focus();
    return;
  }

  if (e.key === 'ArrowRight') {
    e.preventDefault();
    if (e.metaKey || e.altKey) playNextTrack(false);
    else if (state.currentTrack) commitSeek(getCurrentPlaybackTime() + 10);
    return;
  }

  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    if (e.metaKey || e.altKey) playPrevTrack();
    else if (state.currentTrack) commitSeek(Math.max(0, getCurrentPlaybackTime() - 10));
    return;
  }

  if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (state.activeView === 'shorts') {
      if (state.shorts.items.length > 0) playShortAt(state.shorts.index - 1);
    } else {
      setVolume(state.volume + 0.05);
    }
    return;
  }

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (state.activeView === 'shorts') {
      if (state.shorts.items.length > 0) playShortAt(state.shorts.index + 1);
    } else {
      setVolume(state.volume - 0.05);
    }
    return;
  }

  if (e.key === 'm' || e.key === 'M') {
    if (state.isMuted) setVolume(state.previousVolume || 0.8);
    else { state.previousVolume = state.volume; setVolume(0); }
    return;
  }

  if ((e.key === 'l' || e.key === 'L') && state.currentTrack) {
    toggleLike(state.currentTrack);
    return;
  }

  if (e.key === 'Escape') {
    if (connectModalBackdrop && connectModalBackdrop.style.display !== 'none') {
      closeConnectModal();
    } else if (audioOutputPopover && audioOutputPopover.style.display !== 'none') {
      closeAudioOutputPopover();
    } else if (lyricsDrawer && lyricsDrawer.classList.contains('open')) {
      lyricsDrawer.classList.remove('open');
      if (playerLyricsBtn) playerLyricsBtn.classList.remove('active');
    } else if (queueDrawer && queueDrawer.classList.contains('open')) {
      queueDrawer.classList.remove('open');
      if (toggleQueueBtn) toggleQueueBtn.classList.remove('active');
    } else if (state.activeView === 'artist') {
      switchView(state.artistReturnView || 'artists', true);
    } else if (state.activeView === 'now-playing') {
      switchView(state.lastNonNowPlayingView || 'home', true);
    }
  }
});

if ('mediaSession' in navigator) {
  navigator.mediaSession.setActionHandler('play', () => togglePlayPause());
  navigator.mediaSession.setActionHandler('pause', () => togglePlayPause());
  navigator.mediaSession.setActionHandler('previoustrack', () => playPrevTrack());
  navigator.mediaSession.setActionHandler('nexttrack', () => playNextTrack(false));
  navigator.mediaSession.setActionHandler('seekto', (details) => {
    if (details.seekTime !== undefined) commitSeek(details.seekTime);
  });
}

// =============================================================================
// 100% Self-Contained Ambient Soundscape Synthesizer (Plays Alongside Any Song)
// Zero external MP3s or network calls — pure Web Audio API procedural synthesis
// =============================================================================
const AMBIENT_SOUNDSCAPES = [
  {
    id: 'rain',
    title: 'Gentle Rain',
    desc: 'Warm steady rainfall on a quiet windowpane',
    defaultLevel: 0.62,
    icon: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 16.2A4.5 4.5 0 0 0 17.5 8h-1.8A7 7 0 1 0 4 14.9"/><line x1="8" y1="19" x2="7" y2="22"/><line x1="12" y1="19" x2="11" y2="22"/><line x1="16" y1="19" x2="15" y2="22"/></svg>`
  },
  {
    id: 'ocean',
    title: 'Ocean Waves',
    desc: 'Slow rolling coastal tides & distant surf',
    defaultLevel: 0.58,
    icon: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12c2-2.5 4-2.5 6 0s4 2.5 6 0 4-2.5 6 0 2 1.2 2 1.2"/><path d="M2 17c2-2.5 4-2.5 6 0s4 2.5 6 0 4-2.5 6 0 2 1.2 2 1.2"/><path d="M4 7c1.6-2 3.2-2 4.8 0s3.2 2 4.8 0 3.2-2 4.8 0"/></svg>`
  },
  {
    id: 'thunder',
    title: 'Soft Thunder',
    desc: 'Distant rolling storm swells & warm sub-rumble',
    defaultLevel: 0.48,
    icon: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M19 16.9A5 5 0 0 0 18 7h-1.26a8 8 0 1 0-11.62 9"/><polyline points="13 11 9 17 15 17 11 23"/></svg>`
  },
  {
    id: 'fireplace',
    title: 'Cozy Fireplace',
    desc: 'Warm wood hearth with delicate ember crackles',
    defaultLevel: 0.60,
    icon: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2c.5 3.5-2 5.5-2 8.5a4 4 0 0 0 8 0c0-2.5-1.5-4.5-2.5-6-.5 2-2 2.5-2 2.5C14 4.5 13 2.5 12 2z"/><path d="M8.5 14.5A3.5 3.5 0 1 0 15.5 14.5c0 2-1.5 3.5-3.5 3.5s-3.5-1.5-3.5-3.5z"/><line x1="6" y1="21" x2="18" y2="21"/></svg>`
  },
  {
    id: 'wind',
    title: 'Forest Wind',
    desc: 'Gentle breeze drifting through tall pines',
    defaultLevel: 0.50,
    icon: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9.59 4.59A2 2 0 1 1 11 8H2"/><path d="M12.59 19.41A2 2 0 1 0 14 16H2"/><path d="M17.73 7.73A2.5 2.5 0 1 1 19.5 12H2"/></svg>`
  },
  {
    id: 'vinyl',
    title: 'Vinyl Crackle',
    desc: 'Nostalgic analog turntable warmth & soft dust pops',
    defaultLevel: 0.55,
    icon: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/><path d="M12 7a5 5 0 0 1 5 5"/></svg>`
  },
  {
    id: 'cafe',
    title: 'Coffee Shop',
    desc: 'Soft cozy room murmur & warm acoustic ambiance',
    defaultLevel: 0.52,
    icon: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 8h1a4 4 0 0 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/><line x1="6" y1="2" x2="6" y2="4"/><line x1="10" y1="2" x2="10" y2="4"/><line x1="14" y1="2" x2="14" y2="4"/></svg>`
  },
  {
    id: 'brown',
    title: 'Deep Brown Noise',
    desc: 'Velvety low-frequency blanket for focus & sleep',
    defaultLevel: 0.50,
    icon: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`
  }
];

const AMBIENT_PRESETS = {
  rainy_cafe: { label: 'Rainy Lo-Fi Cafe', layers: { rain: 0.65, cafe: 0.45, vinyl: 0.40 } },
  midnight_ocean: { label: 'Midnight Ocean', layers: { ocean: 0.72, wind: 0.34 } },
  cozy_cabin: { label: 'Cozy Cabin', layers: { fireplace: 0.72, rain: 0.48, thunder: 0.36 } },
  deep_focus: { label: 'Deep Focus', layers: { brown: 0.56, rain: 0.38 } }
};

class AmbientEffectsEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.buffers = {};
    this.nodes = new Map(); // id -> { gain, cleanup() }
    this.masterVolume = 0.75;
    this.activePreset = null;
    this.levels = {};
    this.enabled = {};
    AMBIENT_SOUNDSCAPES.forEach(s => {
      this.levels[s.id] = s.defaultLevel;
      this.enabled[s.id] = false;
    });

    try {
      const saved = JSON.parse(localStorage.getItem('spotytube_ambient_levels') || 'null');
      if (saved && typeof saved === 'object') {
        if (typeof saved.masterVolume === 'number') {
          this.masterVolume = Math.max(0, Math.min(1, saved.masterVolume));
        }
        if (saved.levels && typeof saved.levels === 'object') {
          Object.keys(saved.levels).forEach(k => {
            if (typeof saved.levels[k] === 'number' && k in this.levels) {
              this.levels[k] = Math.max(0.05, Math.min(1, saved.levels[k]));
            }
          });
        }
      }
    } catch (e) {}
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();

      // Studio-grade warm mastering bus: gentle soft-saturation + silky high-shelf warmth
      const shaper = this.ctx.createWaveShaper();
      const curve = new Float32Array(2048);
      for (let i = 0; i < 2048; i++) {
        const x = (i * 2) / 2048 - 1;
        curve[i] = Math.tanh(x * 1.25) / Math.tanh(1.25);
      }
      shaper.curve = curve;
      shaper.oversample = '2x';

      const warmth = this.ctx.createBiquadFilter();
      warmth.type = 'highshelf';
      warmth.frequency.value = 5200;
      warmth.gain.value = -3.2;

      const subClean = this.ctx.createBiquadFilter();
      subClean.type = 'highpass';
      subClean.frequency.value = 28;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterVolume * 0.58;
      this.masterGain.connect(subClean).connect(warmth).connect(shaper).connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  getNoiseBuffer(type) {
    if (this.buffers[type]) return this.buffers[type];
    const ctx = this.ensureContext();
    const sr = ctx.sampleRate;
    const len = sr * 12; // 12-second lush uncorrelated stereo loop (zero audible repetition)
    const buf = ctx.createBuffer(2, len, sr);

    for (let ch = 0; ch < 2; ch++) {
      const out = buf.getChannelData(ch);
      if (type === 'pink') {
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + w * 0.0555179;
          b1 = 0.99332 * b1 + w * 0.0750759;
          b2 = 0.96900 * b2 + w * 0.1538520;
          b3 = 0.86650 * b3 + w * 0.3104856;
          b4 = 0.55000 * b4 + w * 0.5329522;
          b5 = -0.7616 * b5 - w * 0.0168980;
          out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.068;
          b6 = w * 0.115926;
        }
      } else if (type === 'brown') {
        // Silky double-smoothed brownian noise (warm sub bass without rumble pops)
        let s1 = 0, s2 = 0;
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1;
          s1 = (s1 + 0.018 * w) * 0.992;
          s2 = s2 * 0.92 + s1 * 0.08;
          out[i] = s2 * 3.8;
        }
      } else if (type === 'raindrops') {
        // Physically modeled water-drop resonance envelopes (no harsh 1-sample clicks!)
        let i = 0;
        while (i < len) {
          if (Math.random() < 0.00055) {
            const amp = 0.14 + Math.random() * 0.36;
            const freq = 1400 + Math.random() * 2400;
            const decay = 0.992 + Math.random() * 0.005;
            const dur = Math.min(len - i, Math.floor(sr * (0.004 + Math.random() * 0.014)));
            let env = amp;
            for (let k = 0; k < dur; k++) {
              const tone = Math.sin((2 * Math.PI * freq * k) / sr) * 0.45 + (Math.random() * 2 - 1) * 0.55;
              out[i + k] += tone * env;
              env *= decay;
            }
            i += Math.floor(dur * 0.5);
          } else {
            i++;
          }
        }
      } else if (type === 'woodcrackle') {
        // Warm crackling hearth wood-fiber pops with decaying wooden transients
        let i = 0;
        while (i < len) {
          if (Math.random() < 0.00042) {
            const amp = 0.18 + Math.random() * 0.52;
            const dur = Math.min(len - i, Math.floor(sr * (0.003 + Math.random() * 0.018)));
            let env = amp;
            let lp = 0;
            const cut = 0.25 + Math.random() * 0.45;
            for (let k = 0; k < dur; k++) {
              lp = lp * (1 - cut) + (Math.random() * 2 - 1) * cut;
              out[i + k] += lp * env;
              env *= 0.985;
            }
            i += Math.floor(dur * 0.6);
          } else {
            i++;
          }
        }
      } else if (type === 'vinyldust') {
        // Authentic soft analog record micro-ticks + smooth dust bursts
        let i = 0;
        while (i < len) {
          if (Math.random() < 0.00028) {
            const amp = 0.10 + Math.random() * 0.28;
            const dur = Math.min(len - i, Math.floor(sr * (0.0012 + Math.random() * 0.004)));
            let env = amp;
            for (let k = 0; k < dur; k++) {
              out[i + k] += (Math.random() * 2 - 1) * env;
              env *= 0.94;
            }
            i += dur;
          } else {
            i++;
          }
        }
      } else {
        for (let i = 0; i < len; i++) {
          out[i] = (Math.random() * 2 - 1) * 0.35;
        }
      }

      // Equal-power cosine crossfade over 4096 samples so loop boundary is 100% invisible
      const fade = Math.min(4096, Math.floor(len / 8));
      for (let i = 0; i < fade; i++) {
        const theta = (i / fade) * (Math.PI * 0.5);
        out[len - fade + i] = out[len - fade + i] * Math.cos(theta) + out[i] * Math.sin(theta);
      }
    }

    this.buffers[type] = buf;
    return buf;
  }

  createLoopSource(type, offset = 0) {
    const ctx = this.ensureContext();
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(type);
    src.loop = true;
    src.start(0, offset % src.buffer.duration);
    return src;
  }

  startSound(id) {
    if (this.nodes.has(id)) return;
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    const channelGain = ctx.createGain();
    channelGain.gain.setValueAtTime(0.0001, now);
    channelGain.gain.exponentialRampToValueAtTime(Math.max(0.01, this.levels[id] * 0.88), now + 0.42);
    channelGain.connect(this.masterGain);

    const sources = [];
    const oscs = [];

    if (id === 'rain') {
      // Layer 1: Warm steady rainfall curtain (dual-band resonant pink noise)
      const s1 = this.createLoopSource('pink', 0.4);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 180;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2100;
      lp.Q.value = 0.55;
      const shelf = ctx.createBiquadFilter();
      shelf.type = 'peaking';
      shelf.frequency.value = 720;
      shelf.Q.value = 0.8;
      shelf.gain.value = 2.8;
      s1.connect(hp).connect(lp).connect(shelf).connect(channelGain);
      sources.push(s1);

      // Layer 2: Distant soft window mist (slowly breathing rain intensity)
      const mist = this.createLoopSource('pink', 5.7);
      const mistBp = ctx.createBiquadFilter();
      mistBp.type = 'bandpass';
      mistBp.frequency.value = 3100;
      mistBp.Q.value = 0.7;
      const mistGain = ctx.createGain();
      mistGain.gain.value = 0.16;
      const rainLfo = ctx.createOscillator();
      rainLfo.frequency.value = 0.08;
      const rainDepth = ctx.createGain();
      rainDepth.gain.value = 0.05;
      rainLfo.connect(rainDepth).connect(mistGain.gain);
      rainLfo.start();
      oscs.push(rainLfo);
      mist.connect(mistBp).connect(mistGain).connect(channelGain);
      sources.push(mist);

      // Layer 3: Organic resonant water droplets
      const drops = this.createLoopSource('raindrops', 1.9);
      const dropBp = ctx.createBiquadFilter();
      dropBp.type = 'bandpass';
      dropBp.frequency.value = 2600;
      dropBp.Q.value = 0.9;
      const dropGain = ctx.createGain();
      dropGain.gain.value = 0.38;
      drops.connect(dropBp).connect(dropGain).connect(channelGain);
      sources.push(drops);
    } else if (id === 'ocean') {
      // Layer 1: Deep rolling tide swell
      const s1 = this.createLoopSource('brown', 0.0);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 290;
      lp.Q.value = 0.8;

      const waveGain = ctx.createGain();
      waveGain.gain.value = 0.62;

      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.095;
      const lfoFilterDepth = ctx.createGain();
      lfoFilterDepth.gain.value = 190;
      lfo.connect(lfoFilterDepth).connect(lp.frequency);

      const lfoAmpDepth = ctx.createGain();
      lfoAmpDepth.gain.value = 0.34;
      lfo.connect(lfoAmpDepth).connect(waveGain.gain);
      lfo.start();
      oscs.push(lfo);

      s1.connect(lp).connect(waveGain).connect(channelGain);
      sources.push(s1);

      // Layer 2: Soft receding shoreline seafoam (offset phase!)
      const surf = this.createLoopSource('pink', 4.2);
      const surfBp = ctx.createBiquadFilter();
      surfBp.type = 'bandpass';
      surfBp.frequency.value = 920;
      surfBp.Q.value = 0.65;
      const surfGain = ctx.createGain();
      surfGain.gain.value = 0.24;
      const foamLfo = ctx.createOscillator();
      foamLfo.frequency.value = 0.14;
      const foamDepth = ctx.createGain();
      foamDepth.gain.value = 0.14;
      foamLfo.connect(foamDepth).connect(surfGain.gain);
      foamLfo.start();
      oscs.push(foamLfo);
      surf.connect(surfBp).connect(surfGain).connect(waveGain);
      sources.push(surf);
    } else if (id === 'thunder') {
      // Rolling sub-bass distant storm rumbles + subtle rain backdrop
      const s1 = this.createLoopSource('brown', 1.7);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 115;
      lp.Q.value = 1.6;
      const swell = ctx.createGain();
      swell.gain.value = 0.68;

      const lfo1 = ctx.createOscillator();
      lfo1.frequency.value = 0.055;
      const d1 = ctx.createGain();
      d1.gain.value = 0.48;
      lfo1.connect(d1).connect(swell.gain);
      lfo1.start();
      oscs.push(lfo1);

      const lfo2 = ctx.createOscillator();
      lfo2.frequency.value = 0.16;
      const d2 = ctx.createGain();
      d2.gain.value = 52;
      lfo2.connect(d2).connect(lp.frequency);
      lfo2.start();
      oscs.push(lfo2);

      s1.connect(lp).connect(swell).connect(channelGain);
      sources.push(s1);
    } else if (id === 'fireplace') {
      // Layer 1: Warm glowing hearth ember body
      const rumble = this.createLoopSource('brown', 0.8);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 185;
      const rumbleGain = ctx.createGain();
      rumbleGain.gain.value = 0.66;
      const flameLfo = ctx.createOscillator();
      flameLfo.frequency.value = 0.31;
      const flameDepth = ctx.createGain();
      flameDepth.gain.value = 0.14;
      flameLfo.connect(flameDepth).connect(rumbleGain.gain);
      flameLfo.start();
      oscs.push(flameLfo);
      rumble.connect(lp).connect(rumbleGain).connect(channelGain);
      sources.push(rumble);

      // Layer 2: Soft roaring flame mid-air
      const air = this.createLoopSource('pink', 3.4);
      const airBp = ctx.createBiquadFilter();
      airBp.type = 'bandpass';
      airBp.frequency.value = 460;
      airBp.Q.value = 0.7;
      const airGain = ctx.createGain();
      airGain.gain.value = 0.18;
      air.connect(airBp).connect(airGain).connect(channelGain);
      sources.push(air);

      // Layer 3: Organic snapping cedar wood embers
      const pops = this.createLoopSource('woodcrackle', 0.2);
      const popBp = ctx.createBiquadFilter();
      popBp.type = 'bandpass';
      popBp.frequency.value = 1950;
      popBp.Q.value = 0.85;
      const popGain = ctx.createGain();
      popGain.gain.value = 0.78;
      pops.connect(popBp).connect(popGain).connect(channelGain);
      sources.push(pops);
    } else if (id === 'wind') {
      // Dual drifting alpine air streams (warm body + gentle whistling harmonic)
      const s1 = this.createLoopSource('pink', 1.4);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 390;
      bp.Q.value = 1.9;

      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.075;
      const lfoDepth = ctx.createGain();
      lfoDepth.gain.value = 175;
      lfo.connect(lfoDepth).connect(bp.frequency);
      lfo.start();
      oscs.push(lfo);

      const windGain = ctx.createGain();
      windGain.gain.value = 0.68;
      const gustLfo = ctx.createOscillator();
      gustLfo.frequency.value = 0.12;
      const gustDepth = ctx.createGain();
      gustDepth.gain.value = 0.22;
      gustLfo.connect(gustDepth).connect(windGain.gain);
      gustLfo.start();
      oscs.push(gustLfo);

      s1.connect(bp).connect(windGain).connect(channelGain);
      sources.push(s1);
    } else if (id === 'vinyl') {
      // Authentic warm lo-fi turntable: micro-dust ticks + gentle stylus warmth + subtle motor hum
      const dust = this.createLoopSource('vinyldust', 2.9);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1100;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 4200;
      const dustGain = ctx.createGain();
      dustGain.gain.value = 0.62;
      dust.connect(hp).connect(lp).connect(dustGain).connect(channelGain);
      sources.push(dust);

      const hiss = this.createLoopSource('pink', 0.5);
      const hissBp = ctx.createBiquadFilter();
      hissBp.type = 'bandpass';
      hissBp.frequency.value = 1450;
      hissBp.Q.value = 0.6;
      const hissGain = ctx.createGain();
      hissGain.gain.value = 0.13;
      hiss.connect(hissBp).connect(hissGain).connect(channelGain);
      sources.push(hiss);

      const rumble = this.createLoopSource('brown', 4.1);
      const rLp = ctx.createBiquadFilter();
      rLp.type = 'lowpass';
      rLp.frequency.value = 95;
      const rGain = ctx.createGain();
      rGain.gain.value = 0.14;
      rumble.connect(rLp).connect(rGain).connect(channelGain);
      sources.push(rumble);
    } else if (id === 'cafe') {
      // Cozy warm coffeehouse acoustic murmur + subtle muffled voice formants
      const room = this.createLoopSource('pink', 3.1);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 480;
      bp.Q.value = 0.72;
      const murmur = ctx.createGain();
      murmur.gain.value = 0.52;

      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.19;
      const depth = ctx.createGain();
      depth.gain.value = 0.11;
      lfo.connect(depth).connect(murmur.gain);
      lfo.start();
      oscs.push(lfo);

      room.connect(bp).connect(murmur).connect(channelGain);
      sources.push(room);

      const formant = this.createLoopSource('pink', 7.4);
      const fBp = ctx.createBiquadFilter();
      fBp.type = 'bandpass';
      fBp.frequency.value = 1150;
      fBp.Q.value = 1.4;
      const fGain = ctx.createGain();
      fGain.gain.value = 0.16;
      const fLfo = ctx.createOscillator();
      fLfo.frequency.value = 0.37;
      const fDepth = ctx.createGain();
      fDepth.gain.value = 0.08;
      fLfo.connect(fDepth).connect(fGain.gain);
      fLfo.start();
      oscs.push(fLfo);
      formant.connect(fBp).connect(fGain).connect(channelGain);
      sources.push(formant);

      const warmth = this.createLoopSource('brown', 2.0);
      const wLp = ctx.createBiquadFilter();
      wLp.type = 'lowpass';
      wLp.frequency.value = 230;
      const wGain = ctx.createGain();
      wGain.gain.value = 0.36;
      warmth.connect(wLp).connect(wGain).connect(channelGain);
      sources.push(warmth);
    } else {
      // Silky Deep Focus Brown Noise (warm velvet sub-tailored stereo)
      const s1 = this.createLoopSource('brown', 0.4);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 285;
      lp.Q.value = 0.55;
      s1.connect(lp).connect(channelGain);
      sources.push(s1);
    }

    this.nodes.set(id, {
      gain: channelGain,
      cleanup: () => {
        const t = ctx.currentTime;
        try {
          channelGain.gain.cancelScheduledValues(t);
          channelGain.gain.setValueAtTime(Math.max(0.0001, channelGain.gain.value), t);
          channelGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
        } catch (e) {}
        setTimeout(() => {
          sources.forEach(s => { try { s.stop(); s.disconnect(); } catch (e) {} });
          oscs.forEach(o => { try { o.stop(); o.disconnect(); } catch (e) {} });
          try { channelGain.disconnect(); } catch (e) {}
        }, 250);
      }
    });
  }

  stopSound(id) {
    const entry = this.nodes.get(id);
    if (!entry) return;
    this.nodes.delete(id);
    entry.cleanup();
  }

  toggle(id) {
    this.activePreset = null;
    if (this.enabled[id]) {
      this.enabled[id] = false;
      this.stopSound(id);
    } else {
      this.enabled[id] = true;
      this.startSound(id);
    }
    this.syncUI();
  }

  setLevel(id, val01) {
    const clamped = Math.max(0, Math.min(1, val01));
    this.levels[id] = clamped;
    const entry = this.nodes.get(id);
    if (entry && this.ctx) {
      entry.gain.gain.setTargetAtTime(Math.max(0.0001, clamped * 0.85), this.ctx.currentTime, 0.05);
    }
    if (clamped > 0 && !this.enabled[id]) {
      this.enabled[id] = true;
      this.startSound(id);
    } else if (clamped === 0 && this.enabled[id]) {
      this.enabled[id] = false;
      this.stopSound(id);
    }
    this.persist();
    this.syncUI();
  }

  setMasterVolume(val01) {
    this.masterVolume = Math.max(0, Math.min(1, val01));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume * 0.52, this.ctx.currentTime, 0.05);
    }
    this.persist();
  }

  applyPreset(presetKey) {
    const preset = AMBIENT_PRESETS[presetKey];
    if (!preset) return;
    this.stopAll(false);
    this.activePreset = presetKey;
    Object.entries(preset.layers).forEach(([id, level]) => {
      this.levels[id] = level;
      this.enabled[id] = true;
      this.startSound(id);
    });
    this.persist();
    this.syncUI();
    showToast(`Atmosphere: ${preset.label}`);
  }

  stopAll(notify = true) {
    this.activePreset = null;
    AMBIENT_SOUNDSCAPES.forEach(s => {
      this.enabled[s.id] = false;
      this.stopSound(s.id);
    });
    this.syncUI();
    if (notify) showToast('Ambient effects turned off');
  }

  getActiveCount() {
    return Object.values(this.enabled).filter(Boolean).length;
  }

  persist() {
    try {
      localStorage.setItem('spotytube_ambient_levels', JSON.stringify({
        masterVolume: this.masterVolume,
        levels: this.levels
      }));
    } catch (e) {}
  }

  syncUI() {
    const activeCount = this.getActiveCount();
    if (effectsLiveDot) {
      effectsLiveDot.classList.toggle('live', activeCount > 0);
    }
    if (npEffectsShortcutBtn) {
      npEffectsShortcutBtn.classList.toggle('active', activeCount > 0);
      npEffectsShortcutBtn.textContent = activeCount > 0 ? `Effects (${activeCount})` : 'Effects';
    }
    if (effectsPresetsRow) {
      effectsPresetsRow.querySelectorAll('.effect-preset-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.preset === this.activePreset);
      });
    }
    if (effectsCardsGrid) {
      effectsCardsGrid.querySelectorAll('.effect-card').forEach(card => {
        const id = card.dataset.effectId;
        const isOn = Boolean(this.enabled[id]);
        card.classList.toggle('active', isOn);
        const range = card.querySelector('.effect-range-input');
        const pctEl = card.querySelector('.effect-vol-pct');
        const pct = Math.round((this.levels[id] || 0) * 100);
        if (range && document.activeElement !== range) range.value = String(pct);
        if (pctEl) pctEl.textContent = `${pct}%`;
      });
    }
  }
}

const ambientEffects = new AmbientEffectsEngine();

function renderEffectsCards() {
  if (!effectsCardsGrid) return;
  if (effectsMasterRange) {
    effectsMasterRange.value = String(Math.round(ambientEffects.masterVolume * 100));
  }
  if (effectsCardsGrid.children.length === 0) {
    effectsCardsGrid.innerHTML = AMBIENT_SOUNDSCAPES.map(sound => {
      const pct = Math.round((ambientEffects.levels[sound.id] || sound.defaultLevel) * 100);
      return `
        <div class="effect-card" data-effect-id="${sound.id}">
          <div class="effect-card-top">
            <div class="effect-icon-badge">${sound.icon}</div>
            <div class="effect-wave-bars" aria-hidden="true">
              <span></span><span></span><span></span>
            </div>
          </div>
          <div class="effect-card-text">
            <div class="effect-card-title">${escapeHtml(sound.title)}</div>
            <div class="effect-card-desc">${escapeHtml(sound.desc)}</div>
          </div>
          <div class="effect-card-slider-row">
            <input type="range" class="effect-range-input" min="0" max="100" value="${pct}" aria-label="${escapeHtml(sound.title)} level">
            <span class="effect-vol-pct">${pct}%</span>
          </div>
        </div>
      `;
    }).join('');

    effectsCardsGrid.querySelectorAll('.effect-card').forEach(card => {
      const id = card.dataset.effectId;
      const range = card.querySelector('.effect-range-input');
      const pctEl = card.querySelector('.effect-vol-pct');

      card.addEventListener('click', (e) => {
        if (e.target.closest('.effect-card-slider-row')) return;
        ambientEffects.toggle(id);
      });

      if (range) {
        range.addEventListener('input', (e) => {
          e.stopPropagation();
          const val = parseInt(e.target.value, 10) || 0;
          if (pctEl) pctEl.textContent = `${val}%`;
          ambientEffects.setLevel(id, val / 100);
        });
      }
    });
  }
  ambientEffects.syncUI();
}

if (effectsMasterRange) {
  effectsMasterRange.addEventListener('input', (e) => {
    const val = parseInt(e.target.value, 10) || 0;
    ambientEffects.setMasterVolume(val / 100);
  });
}

if (effectsStopAllBtn) {
  effectsStopAllBtn.addEventListener('click', () => ambientEffects.stopAll(true));
}

if (effectsPresetsRow) {
  effectsPresetsRow.querySelectorAll('.effect-preset-btn').forEach(btn => {
    btn.addEventListener('click', () => ambientEffects.applyPreset(btn.dataset.preset));
  });
}

// =============================================================================
// Followed Artists Library + Shuffle Across All Followed Artists
// =============================================================================
function isArtistFollowed(name) {
  const norm = String(name || '').replace(/\s*-\s*Topic$/i, '').trim().toLowerCase();
  if (!norm) return false;
  return state.followedArtists.some(a => a && String(a.name || '').toLowerCase() === norm);
}

function updateArtistFollowButton(artistName) {
  if (!artistFollowBtn) return;
  const following = isArtistFollowed(artistName);
  artistFollowBtn.textContent = following ? 'Following ✓' : 'Follow';
  artistFollowBtn.classList.toggle('following', following);
}

function renderFollowedArtistsGrid() {
  if (!followedArtistsGrid) return;
  if (!state.followedArtists || state.followedArtists.length === 0) {
    followedArtistsGrid.innerHTML = `<div class="empty-table-state" style="grid-column: 1 / -1;"><strong>No followed artists yet</strong>Follow an artist above or tap any artist name to save them here.</div>`;
    return;
  }

  followedArtistsGrid.innerHTML = state.followedArtists.map((artist, idx) => {
    const thumb = artist.avatar || DEFAULT_FIGMA_ART[idx % DEFAULT_FIGMA_ART.length];
    const ytClass = isYtLetterboxUrl(thumb) ? ' yt-crop-thumb' : '';
    return `
      <div class="artist-lib-card" data-artist="${escapeHtml(artist.name)}">
        <button class="artist-lib-unfollow" title="Unfollow">✕</button>
        <div class="artist-lib-avatar-wrap">
          <img class="artist-lib-avatar${ytClass}" src="${escapeHtml(thumb)}" alt="${escapeHtml(artist.name)}" loading="lazy">
        </div>
        <div class="artist-lib-name">${escapeHtml(artist.name)}</div>
      </div>
    `;
  }).join('');

  followedArtistsGrid.querySelectorAll('.artist-lib-card').forEach(card => {
    const name = card.dataset.artist;
    const item = state.followedArtists.find(a => a && a.name === name);
    card.addEventListener('click', (e) => {
      if (e.target.closest('.artist-lib-unfollow')) return;
      openArtistView(name, item ? item.avatar : '');
    });
    const unfollowBtn = card.querySelector('.artist-lib-unfollow');
    if (unfollowBtn) {
      unfollowBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleFollowArtist(name, item ? item.avatar : '');
      });
    }
  });
}

async function toggleFollowArtist(artistName, avatar = '') {
  const cleanName = String(artistName || '').replace(/\s*-\s*Topic$/i, '').trim();
  if (!cleanName) return;
  const already = isArtistFollowed(cleanName);
  try {
    if (already) {
      const res = await fetch(`/api/artists?name=${encodeURIComponent(cleanName)}`, { method: 'DELETE' });
      const data = await res.json();
      state.followedArtists = Array.isArray(data.artists)
        ? data.artists
        : state.followedArtists.filter(a => String(a.name || '').toLowerCase() !== cleanName.toLowerCase());
      showToast(`Unfollowed ${cleanName}`);
    } else {
      const res = await fetch('/api/artists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: cleanName, avatar })
      });
      const data = await res.json();
      if (Array.isArray(data.artists)) {
        state.followedArtists = data.artists;
      } else {
        state.followedArtists = [{ name: cleanName, avatar, followedAt: Date.now() }, ...state.followedArtists];
      }
      showToast(`Following ${cleanName}`);
    }
    try { localStorage.setItem('qelora_followed_artists', JSON.stringify(state.followedArtists)); } catch (e) {}
    updateArtistFollowButton(cleanName);
    renderFollowedArtistsGrid();
  } catch (err) {
    showToast('Could not update followed artists');
  }
}

if (artistFollowBtn) {
  artistFollowBtn.addEventListener('click', () => {
    if (state.activeArtist && state.activeArtist.name) {
      const avatar = (artistHeroAvatar && artistHeroAvatar.src) || '';
      toggleFollowArtist(state.activeArtist.name, avatar);
    }
  });
}

async function followFromInput() {
  const name = followArtistInput ? followArtistInput.value.trim() : '';
  if (!name) return;
  if (isArtistFollowed(name)) {
    showToast(`Already following ${name}`);
    return;
  }
  followArtistInput.value = '';
  showToast(`Following ${name}...`);
  await toggleFollowArtist(name, '');
}

if (addFollowArtistBtn) addFollowArtistBtn.addEventListener('click', followFromInput);
if (followArtistInput) {
  followArtistInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') followFromInput();
  });
}

if (shuffleFollowedArtistsBtn) {
  shuffleFollowedArtistsBtn.addEventListener('click', async () => {
    if (!state.followedArtists || state.followedArtists.length === 0) {
      showToast('Follow at least one artist first');
      return;
    }
    showToast('Shuffling followed artists...');
    try {
      const res = await fetch('/api/artists/shuffle', { cache: 'no-store' });
      const data = await res.json();
      const tracks = (data.tracks || []).filter(t => t && t.id && !isTrackDisliked(t.id));
      if (tracks.length === 0) {
        showToast('No tracks found for followed artists');
        return;
      }
      registerTracks(tracks);
      state.currentSourceLabel = 'FOLLOWED ARTISTS SHUFFLE';
      state.queueVibeLabel = 'Followed Artists';
      state.shuffleMode = 'shuffle';
      if (shuffleBtn) shuffleBtn.classList.add('active');
      playTrack(tracks[0], tracks);
      showToast(`Shuffling ${tracks.length} tracks from your artists`);
    } catch (e) {
      showToast('Could not shuffle followed artists');
    }
  });
}

// =============================================================================
// Proactive Queue Preloader & Hover URL Warmup (Instant Track Switching!)
// =============================================================================
let queuePreloadTimer = null;
const preloadedTrackTimestamps = new Map(); // id -> ms timestamp (45s TTL so aborted/evicted tracks can re-preload)

function scheduleQueuePreload() {
  clearTimeout(queuePreloadTimer);
  queuePreloadTimer = setTimeout(() => {
    if (!state.queue || state.queue.length === 0) return;
    const now = Date.now();
    const upcoming = [];
    const nextPrimary = getNextUpcomingTrack();
    if (nextPrimary && nextPrimary.id && (!state.currentTrack || nextPrimary.id !== state.currentTrack.id)) {
      const prevTs = preloadedTrackTimestamps.get(nextPrimary.id) || 0;
      if (now - prevTs > 45000) upcoming.push(nextPrimary.id);
    }
    for (let offset = 1; offset <= 2; offset++) {
      const idx = state.queueIndex + offset;
      if (idx >= 0 && idx < state.queue.length) {
        const t = state.queue[idx];
        if (t && t.id && (!state.currentTrack || t.id !== state.currentTrack.id) && !upcoming.includes(t.id)) {
          const prevTs = preloadedTrackTimestamps.get(t.id) || 0;
          if (now - prevTs > 45000) upcoming.push(t.id);
        }
      }
    }
    if (upcoming.length === 0) return;
    upcoming.slice(0, 2).forEach(id => preloadedTrackTimestamps.set(id, now));
    const q = encodeURIComponent(state.currentBitrate || 'auto');
    fetch(`/api/preload?ids=${encodeURIComponent(upcoming.slice(0, 2).join(','))}&quality=${q}`, { cache: 'no-store' }).catch(() => {});
  }, 600);
}

// Lightweight Hover-to-Prewarm: resolves YouTube direct audio URL when hovering any song card/row for >240ms
let hoverPrewarmTimer = null;
const hoverWarmedUrls = new Map();
document.addEventListener('mouseover', (e) => {
  const card = e.target && e.target.closest ? e.target.closest('[data-id]') : null;
  if (!card) return;
  const vid = card.dataset.id;
  if (!vid || !/^[a-zA-Z0-9_-]{11}$/.test(vid)) return;
  if (state.currentTrack && state.currentTrack.id === vid) return;
  const last = hoverWarmedUrls.get(vid) || 0;
  if (Date.now() - last < 120000) return;
  clearTimeout(hoverPrewarmTimer);
  hoverPrewarmTimer = setTimeout(() => {
    hoverWarmedUrls.set(vid, Date.now());
    fetch(`/api/preload-url?id=${encodeURIComponent(vid)}`, { cache: 'no-store' }).catch(() => {});
  }, 240);
});
document.addEventListener('mouseout', (e) => {
  if (e.target && e.target.closest && e.target.closest('[data-id]')) {
    clearTimeout(hoverPrewarmTimer);
  }
});

// =============================================================================
// Short Songs Vertical Video Feed (Single-Stream Native HLS + Auto-Scroll + Unlimited)
// =============================================================================
// Short Songs Vertical Video Feed (Single-Stream Native HLS, Preload Queue,
// Pull-to-Refresh, Zero-Duplicate History & YouTube/Instagram Smooth Transitions)
// =============================================================================
let shortPlaybackToken = 0;
let shortWatchedCurrentSeconds = 0;
const shortSessionCompletedIds = new Set();
const shortsPullRefresh = document.getElementById('shortsPullRefresh');
const shortAutoOnIcon = document.getElementById('shortAutoOnIcon');
const shortAutoOffIcon = document.getElementById('shortAutoOffIcon');

// Persistent watched-Shorts ring buffer + title dedupe so previously watched Shorts NEVER repeat
let seenShortIdsList = [];
try {
  const savedSeen = JSON.parse(localStorage.getItem('qelora_seen_shorts') || '[]');
  if (Array.isArray(savedSeen)) seenShortIdsList = savedSeen.filter(Boolean).slice(-900);
} catch (e) {}
const seenShortTitlesSet = new Set();
try {
  const savedTitles = JSON.parse(localStorage.getItem('qelora_seen_short_titles') || '[]');
  if (Array.isArray(savedTitles)) savedTitles.filter(Boolean).slice(-400).forEach(k => seenShortTitlesSet.add(k));
} catch (e) {}
let shortsRefreshSeed = Math.floor(Math.random() * 64);

function normalizeShortTitleKey(t) {
  return String(t || '').toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\b(shorts?|reels?|aesthetic|lyrics?|lyric|edit|edits|viral|trending|status|whatsapp|slowed|reverb|lofi|lo-fi|song|songs|music|best|part|full|hd|4k|video|audio|official|instagram|yt|youtube|mix|mashup|vibe|vibes)\b/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 48);
}

function isFuzzyDuplicateShortClient(titleKey, existingSet) {
  if (!titleKey || titleKey.length < 4 || !existingSet || existingSet.size === 0) return false;
  if (existingSet.has(titleKey)) return true;
  const candWords = new Set(titleKey.split(' ').filter(w => w.length >= 3));
  if (candWords.size === 0) return false;
  for (const ex of existingSet) {
    if (!ex || ex.length < 4) continue;
    if (titleKey.length >= 8 && ex.length >= 8 && (titleKey.includes(ex) || ex.includes(titleKey))) return true;
    const exWords = new Set(ex.split(' ').filter(w => w.length >= 3));
    if (exWords.size === 0) continue;
    let overlap = 0;
    candWords.forEach(w => { if (exWords.has(w)) overlap++; });
    const denom = Math.min(candWords.size, exWords.size);
    if (denom >= 2 && (overlap / denom) >= 0.6) return true;
  }
  return false;
}

function rememberShortWatched(clip) {
  if (!clip || !clip.id) return;
  if (!seenShortIdsList.includes(clip.id)) {
    seenShortIdsList.push(clip.id);
    if (seenShortIdsList.length > 900) seenShortIdsList = seenShortIdsList.slice(-900);
    try { localStorage.setItem('qelora_seen_shorts', JSON.stringify(seenShortIdsList)); } catch (e) {}
  }
  const tk = normalizeShortTitleKey(clip.title);
  if (tk.length >= 4) {
    seenShortTitlesSet.add(tk);
    try { localStorage.setItem('qelora_seen_short_titles', JSON.stringify(Array.from(seenShortTitlesSet).slice(-400))); } catch (e) {}
  }
  // Persist on server disk so Shorts NEVER repeat across app restarts or web resets!
  fetch('/api/shorts/watched', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: clip.id, title: clip.title || '' })
  }).catch(() => {});
}

function getAllExcludeShortIds() {
  const merged = new Set(seenShortIdsList.slice(-340));
  (state.shorts.items || []).forEach(s => { if (s && s.id) merged.add(s.id); });
  return Array.from(merged).slice(-360).join(',');
}

function getAllExcludeShortTitles() {
  const titles = new Set(Array.from(seenShortTitlesSet).slice(-80));
  (state.shorts.items || []).forEach(s => {
    const tk = normalizeShortTitleKey(s && s.title);
    if (tk.length >= 4) titles.add(tk);
  });
  return Array.from(titles).slice(-90).join('||');
}

function updateShortAutoScrollUI() {
  if (shortAutoScrollBtn) {
    shortAutoScrollBtn.classList.toggle('active-rail', state.shorts.autoScroll);
    shortAutoScrollBtn.title = state.shorts.autoScroll ? 'Auto-Scroll: ON' : 'Loop Current Clip';
  }
  if (shortAutoOnIcon) shortAutoOnIcon.style.display = state.shorts.autoScroll ? 'block' : 'none';
  if (shortAutoOffIcon) shortAutoOffIcon.style.display = state.shorts.autoScroll ? 'none' : 'block';
  if (shortVideoEl) {
    shortVideoEl.loop = !state.shorts.autoScroll;
  }
}

function enterShortsView() {
  if (!audio.paused) {
    audio.pause();
    state.isPlaying = false;
    updatePlayPauseUI(false);
  }
  updateShortAutoScrollUI();
  if (!state.shorts.loaded || state.shorts.items.length === 0) {
    loadShortsFeed('', false);
    return;
  }
  // If user already watched current clip (>= 3s) before leaving Shorts, advance directly to the next unseen clip!
  const curClip = state.shorts.items[state.shorts.index];
  if (curClip && shortSessionCompletedIds.has(curClip.id)) {
    if (state.shorts.index + 1 < state.shorts.items.length) {
      playShortAt(state.shorts.index + 1, 1);
      return;
    }
    loadShortsFeed(state.shorts.customQuery || '', true);
    return;
  }
  playShortAt(state.shorts.index, 0);
}

function pauseShortsPlayer() {
  if (shortVideoEl) { try { shortVideoEl.pause(); } catch (e) {} }
  if (standbyShortVideoEl) { try { standbyShortVideoEl.pause(); } catch (e) {} }
  syncNativeLyricsClock(true);
}

function preloadUpcomingShortClip(idx) {
  const items = state.shorts.items || [];
  const next = items[idx + 1];
  if (!next || !next.id || !standbyShortVideoEl) return;
  const prewarmIds = items.slice(idx + 2, idx + 5).map(s => s.id).filter(Boolean).join(',');
  const nextSrc = `/api/short-hls?id=${encodeURIComponent(next.id)}${prewarmIds ? `&prewarm=${encodeURIComponent(prewarmIds)}` : ''}`;
  if (standbyShortVideoEl.dataset.preloadId !== next.id) {
    standbyShortVideoEl.dataset.preloadId = next.id;
    standbyShortVideoEl.classList.remove('landscape-fit');
    standbyShortVideoEl.muted = true;
    standbyShortVideoEl.volume = state.volume;
    standbyShortVideoEl.pause();
    standbyShortVideoEl.src = nextSrc;
    standbyShortVideoEl.load();
  }
}

async function loadShortsFeed(customQuery = '', forceRefresh = false) {
  state.shorts.customQuery = customQuery || '';
  state.shorts.page = 0;
  state.shorts.loadingMore = false;
  if (forceRefresh) {
    shortsRefreshSeed = (shortsRefreshSeed + 7 + Math.floor(Math.random() * 11)) % 64;
    if (shortsPullRefresh) shortsPullRefresh.classList.add('visible', 'refreshing');
  }
  if (shortLoadingBadge) { shortLoadingBadge.style.display = 'block'; shortLoadingBadge.textContent = 'Loading...'; }
  try {
    const filterUnseen = (list) => {
      const batchTitles = new Set(seenShortTitlesSet);
      const seenNow = new Set(seenShortIdsList);
      return (list || []).filter(s => {
        if (!s || !s.id || isTrackDisliked(s.id)) return false;
        if (seenNow.has(s.id)) return false;
        const tk = normalizeShortTitleKey(s.title);
        if (isFuzzyDuplicateShortClient(tk, batchTitles)) return false;
        seenNow.add(s.id);
        if (tk.length >= 4) batchTitles.add(tk);
        return true;
      });
    };

    const fetchWave = async (pageNum, seedVal) => {
      const params = new URLSearchParams();
      if (customQuery) params.set('q', customQuery);
      if (forceRefresh || pageNum > 0) params.set('refresh', '1');
      params.set('page', String(pageNum));
      params.set('seed', String(seedVal));
      const excl = getAllExcludeShortIds();
      if (excl) params.set('exclude', excl);
      const exclTitles = getAllExcludeShortTitles();
      if (exclTitles) params.set('excludeTitles', exclTitles);
      params.set('t', String(Date.now()));
      const res = await fetch(`/api/shorts?${params.toString()}`, { cache: 'no-store' });
      return res.json();
    };

    let data = await fetchWave(0, shortsRefreshSeed);
    let items = filterUnseen(data.shorts);

    // If few unseen items returned, fetch another fresh wave instead of EVER re-playing old watched videos!
    if (items.length < 5) {
      const extraSeed = (shortsRefreshSeed + 13) % 64;
      const data2 = await fetchWave(1, extraSeed);
      const extra = filterUnseen(data2.shorts).filter(s => !items.some(x => x.id === s.id));
      items = [...items, ...extra];
      state.shorts.page = 1;
    }

    state.shorts.items = items;
    state.shorts.index = 0;
    state.shorts.loaded = true;
    registerTracks(items);
    if (items.length === 0) {
      if (shortMetaTitle) shortMetaTitle.textContent = 'Pull down to discover new Shorts';
      if (shortLoadingBadge) shortLoadingBadge.style.display = 'none';
      return;
    }
    playShortAt(0, forceRefresh ? -1 : 0);
  } catch (e) {
    if (shortLoadingBadge) shortLoadingBadge.style.display = 'none';
    showToast('Could not load short clips');
  } finally {
    if (shortsPullRefresh) {
      setTimeout(() => shortsPullRefresh.classList.remove('visible', 'refreshing'), 280);
    }
  }
}

async function loadMoreShorts() {
  if (state.shorts.loadingMore) return;
  state.shorts.loadingMore = true;
  try {
    const nextPage = (state.shorts.page || 0) + 1;
    const excl = getAllExcludeShortIds();
    const exclTitles = getAllExcludeShortTitles();
    const params = new URLSearchParams();
    if (state.shorts.customQuery) params.set('q', state.shorts.customQuery);
    params.set('page', String(nextPage));
    params.set('seed', String(shortsRefreshSeed));
    if (excl) params.set('exclude', excl);
    if (exclTitles) params.set('excludeTitles', exclTitles);
    params.set('t', String(Date.now()));
    const res = await fetch(`/api/shorts?${params.toString()}`, { cache: 'no-store' });
    const data = await res.json();
    const existingSet = new Set([...seenShortIdsList, ...state.shorts.items.map(s => s.id)]);
    const existingTitles = new Set([
      ...Array.from(seenShortTitlesSet),
      ...state.shorts.items.map(s => normalizeShortTitleKey(s.title)).filter(k => k.length >= 4)
    ]);
    const fresh = (data.shorts || []).filter(s => {
      if (!s || !s.id || existingSet.has(s.id) || isTrackDisliked(s.id)) return false;
      const tk = normalizeShortTitleKey(s.title);
      if (isFuzzyDuplicateShortClient(tk, existingTitles)) return false;
      existingSet.add(s.id);
      if (tk.length >= 4) existingTitles.add(tk);
      return true;
    });
    if (fresh.length > 0) {
      state.shorts.page = nextPage;
      state.shorts.items.push(...fresh);
      registerTracks(fresh);
      preloadUpcomingShortClip(state.shorts.index);
    }
  } catch (e) {}
  state.shorts.loadingMore = false;
}

function playShortAt(idx, slideDir = 0) {
  const items = state.shorts.items || [];
  if (items.length === 0 || !shortVideoEl) return;
  const safeIdx = Math.max(0, Math.min(idx, items.length - 1));
  state.shorts.index = safeIdx;
  const clip = items[safeIdx];
  const token = ++shortPlaybackToken;
  shortWatchedCurrentSeconds = 0;
  rememberShortWatched(clip);

  // Sync Short's thumbnail artwork color palette to Beat Glow!
  const shortThumb = clip.thumbnail || `https://i.ytimg.com/vi/${clip.id}/hqdefault.jpg`;
  postBeatGlowMessage({
    action: 'nowPlaying',
    artwork: shortThumb,
    hex: ''
  });

  // Smooth YouTube/Instagram vertical slide transition
  if (shortsPlayerFrame && slideDir !== 0) {
    shortsPlayerFrame.classList.remove('anim-slide-up', 'anim-slide-down');
    void shortsPlayerFrame.offsetWidth;
    shortsPlayerFrame.classList.add(slideDir > 0 ? 'anim-slide-up' : 'anim-slide-down');
  }

  // Unlimited infinite scroll: proactively load next batch well in advance!
  if (safeIdx >= items.length - 6) {
    loadMoreShorts();
  }

  if (shortMetaTitle) shortMetaTitle.textContent = clip.title || 'Short Clip';
  if (shortMetaArtist) shortMetaArtist.textContent = clip.artist || 'Aesthetic Cut';
  if (shortViewsBadge) {
    if (clip.viewsLabel) {
      shortViewsBadge.textContent = `${clip.viewsLabel} views`;
      shortViewsBadge.style.display = 'inline-block';
    } else {
      shortViewsBadge.style.display = 'none';
    }
  }
  if (shortLikeBtn) shortLikeBtn.classList.toggle('liked', isTrackLiked(clip.id));
  if (shortProgressFill) shortProgressFill.style.width = '0%';

  const nextIds = items.slice(safeIdx + 1, safeIdx + 4).map(s => s.id).filter(Boolean).join(',');

  // Zero-Gap Instant Swap: promote already-buffered standby <video> directly if it matches `clip.id`!
  const standbyMatches = Boolean(
    standbyShortVideoEl &&
    standbyShortVideoEl.dataset.preloadId === clip.id &&
    standbyShortVideoEl.readyState >= 2 &&
    standbyShortVideoEl.src
  );

  if (standbyMatches) {
    try { shortVideoEl.pause(); } catch (e) {}
    const prevActive = shortVideoEl;
    shortVideoEl = standbyShortVideoEl;
    standbyShortVideoEl = prevActive;

    shortVideoEl.classList.remove('standby-short');
    shortVideoEl.classList.add('active-short');
    standbyShortVideoEl.classList.remove('active-short', 'landscape-fit');
    standbyShortVideoEl.classList.add('standby-short');
    standbyShortVideoEl.dataset.preloadId = '';

    shortVideoEl.loop = !state.shorts.autoScroll;
    shortVideoEl.muted = state.shorts.muted;
    shortVideoEl.volume = state.volume;
    shortVideoEl.dataset.retried = '0';
    if (shortVideoEl.videoWidth > 0 && shortVideoEl.videoHeight > 0) {
      shortVideoEl.classList.toggle('landscape-fit', shortVideoEl.videoWidth > shortVideoEl.videoHeight * 1.1);
    }
    if (shortLoadingBadge) shortLoadingBadge.style.display = 'none';
    if (shortPosterImg) shortPosterImg.style.display = 'none';

    try { shortVideoEl.currentTime = 0; } catch (e) {}
    if (state.activeView === 'shorts') {
      shortVideoEl.play().catch(() => {});
    }
    preloadUpcomingShortClip(safeIdx);
    syncNativeLyricsClock(true);
    return;
  }

  // Fallback load into active video element if not yet pre-buffered (first open or fast multi-skip)
  if (shortPosterImg) {
    shortPosterImg.src = shortThumb;
    shortPosterImg.style.display = 'block';
  }
  if (shortLoadingBadge) {
    shortLoadingBadge.style.display = 'block';
    shortLoadingBadge.textContent = 'Loading...';
  }

  shortVideoEl.pause();
  shortVideoEl.classList.remove('landscape-fit');
  shortVideoEl.loop = !state.shorts.autoScroll;
  shortVideoEl.muted = state.shorts.muted;
  shortVideoEl.volume = state.volume;
  shortVideoEl.dataset.retried = '0';

  const hlsSrc = `/api/short-hls?id=${encodeURIComponent(clip.id)}${nextIds ? `&prewarm=${encodeURIComponent(nextIds)}` : ''}`;
  shortVideoEl.src = hlsSrc;
  shortVideoEl.load();
  preloadUpcomingShortClip(safeIdx);

  const startPlay = () => {
    if (token !== shortPlaybackToken || state.activeView !== 'shorts') return;
    shortVideoEl.play().catch(() => {});
  };
  shortVideoEl.onloadedmetadata = () => {
    if (token !== shortPlaybackToken) return;
    if (shortVideoEl.videoWidth > 0 && shortVideoEl.videoHeight > 0) {
      const isLandscape = shortVideoEl.videoWidth > shortVideoEl.videoHeight * 1.1;
      shortVideoEl.classList.toggle('landscape-fit', isLandscape);
    }
  };
  shortVideoEl.oncanplay = startPlay;
  shortVideoEl.onerror = () => {
    if (token !== shortPlaybackToken || state.activeView !== 'shorts') return;
    if (shortVideoEl.dataset.retried !== '1') {
      shortVideoEl.dataset.retried = '1';
      const resumeAt = shortVideoEl.currentTime || 0;
      shortVideoEl.src = `/api/short-hls?id=${encodeURIComponent(clip.id)}&refresh=1&t=${Date.now()}`;
      shortVideoEl.load();
      shortVideoEl.onloadedmetadata = () => {
        if (token !== shortPlaybackToken) return;
        if (resumeAt > 0.5) { try { shortVideoEl.currentTime = resumeAt; } catch (e) {} }
        shortVideoEl.play().catch(() => {});
      };
    }
  };
  startPlay();
  syncNativeLyricsClock(true);
}

function attachShortVideoListeners(el) {
  if (!el) return;
  const hideShortOverlay = () => {
    if (el !== shortVideoEl) return;
    if (shortLoadingBadge) shortLoadingBadge.style.display = 'none';
    if (shortPosterImg) shortPosterImg.style.display = 'none';
  };
  el.addEventListener('loadeddata', hideShortOverlay);
  el.addEventListener('playing', () => {
    if (el !== shortVideoEl) return;
    hideShortOverlay();
    syncNativeLyricsClock(true);
  });
  el.addEventListener('pause', () => {
    if (el !== shortVideoEl) return;
    syncNativeLyricsClock(true);
  });
  el.addEventListener('timeupdate', () => {
    if (el !== shortVideoEl || state.activeView !== 'shorts') return;
    if (el.currentTime > 0.05) hideShortOverlay();
    if (el.currentTime >= 3.0) {
      const clip = state.shorts.items[state.shorts.index];
      if (clip && clip.id) shortSessionCompletedIds.add(clip.id);
    }
    const dur = el.duration || 0;
    if (dur > 0 && Number.isFinite(dur) && shortProgressFill) {
      shortProgressFill.style.width = `${Math.min(100, (el.currentTime / dur) * 100)}%`;
    }
    syncNativeLyricsClock(false);
  });
  el.addEventListener('ended', () => {
    if (el !== shortVideoEl || state.activeView !== 'shorts') return;
    const clip = state.shorts.items[state.shorts.index];
    if (clip && clip.id) shortSessionCompletedIds.add(clip.id);
    syncNativeLyricsClock(true);
    if (state.shorts.autoScroll) {
      if (state.shorts.index + 1 < state.shorts.items.length) {
        playShortAt(state.shorts.index + 1, 1);
      } else {
        loadMoreShorts().then(() => {
          if (state.shorts.index + 1 < state.shorts.items.length) playShortAt(state.shorts.index + 1, 1);
        });
      }
    }
  });
}
attachShortVideoListeners(shortVideoEl);
attachShortVideoListeners(standbyShortVideoEl);

function toggleShortPlayPause() {
  if (!shortVideoEl) return;
  const willPlay = shortVideoEl.paused;
  if (willPlay) shortVideoEl.play().catch(() => {});
  else shortVideoEl.pause();
  if (shortTapIndicator) {
    shortTapIndicator.innerHTML = willPlay
      ? '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M7 4.8v14.4a.8.8 0 0 0 1.22.68l11.4-7.2a.8.8 0 0 0 0-1.36L8.22 4.12A.8.8 0 0 0 7 4.8z"/></svg>'
      : '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><rect x="6" y="4.5" width="4.4" height="15" rx="1.4"/><rect x="13.6" y="4.5" width="4.4" height="15" rx="1.4"/></svg>';
    shortTapIndicator.classList.add('show');
    clearTimeout(toggleShortPlayPause.timer);
    toggleShortPlayPause.timer = setTimeout(() => shortTapIndicator.classList.remove('show'), 520);
  }
}

if (shortsPlayerFrame) {
  let dragStartY = 0;
  let dragging = false;
  let didDragMove = false;
  let wheelLock = 0;

  const beginDrag = (y) => {
    dragStartY = y;
    dragging = true;
    didDragMove = false;
    shortsPlayerFrame.style.transition = 'none';
  };
  const moveDrag = (y) => {
    if (!dragging) return;
    const dy = y - dragStartY;
    if (Math.abs(dy) > 8) didDragMove = true;
    // Rubber-band vertical drag tracking (both Pull-to-Refresh down & swipe next/prev)
    const damped = Math.max(-130, Math.min(130, dy * 0.45));
    shortsPlayerFrame.style.transform = `translate3d(0, ${damped}px, 0)`;
    if (dy > 28 && state.shorts.index === 0 && shortsPullRefresh) {
      shortsPullRefresh.classList.add('visible');
    } else if (shortsPullRefresh && !shortsPullRefresh.classList.contains('refreshing')) {
      shortsPullRefresh.classList.remove('visible');
    }
  };
  const endDrag = (y) => {
    if (!dragging) return;
    dragging = false;
    const dy = y - dragStartY;
    shortsPlayerFrame.style.transition = '';
    shortsPlayerFrame.style.transform = '';
    if (dy > 82 && state.shorts.index === 0) {
      // Pull-to-Refresh at top of Shorts feed (like YouTube / Instagram!)
      loadShortsFeed('', true);
      return;
    }
    if (shortsPullRefresh && !shortsPullRefresh.classList.contains('refreshing')) {
      shortsPullRefresh.classList.remove('visible');
    }
    if (dy < -54) {
      if (state.shorts.index + 1 < state.shorts.items.length) playShortAt(state.shorts.index + 1, 1);
      else loadMoreShorts().then(() => {
        if (state.shorts.index + 1 < state.shorts.items.length) playShortAt(state.shorts.index + 1, 1);
      });
    } else if (dy > 54 && state.shorts.index > 0) {
      playShortAt(state.shorts.index - 1, -1);
    }
  };

  shortsPlayerFrame.addEventListener('click', (e) => {
    if (didDragMove) { didDragMove = false; return; }
    if (e.target.closest('.short-action-rail') || e.target.closest('.short-meta-artist') || e.target.closest('.short-top-mute-btn')) return;
    toggleShortPlayPause();
  });
  shortsPlayerFrame.addEventListener('mousedown', (e) => {
    if (e.target.closest('.short-action-rail') || e.target.closest('.short-meta-artist') || e.target.closest('.short-top-mute-btn')) return;
    beginDrag(e.clientY);
  });
  window.addEventListener('mousemove', (e) => moveDrag(e.clientY));
  window.addEventListener('mouseup', (e) => endDrag(e.clientY));

  shortsPlayerFrame.addEventListener('touchstart', (e) => {
    if (e.touches && e.touches.length > 0) beginDrag(e.touches[0].clientY);
  }, { passive: true });
  shortsPlayerFrame.addEventListener('touchmove', (e) => {
    if (e.touches && e.touches.length > 0) moveDrag(e.touches[0].clientY);
  }, { passive: true });
  shortsPlayerFrame.addEventListener('touchend', (e) => {
    if (e.changedTouches && e.changedTouches.length > 0) endDrag(e.changedTouches[0].clientY);
  }, { passive: true });

  shortsPlayerFrame.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) < 25) return;
    const now = Date.now();
    if (now - wheelLock < 420) return;
    wheelLock = now;
    e.preventDefault();
    if (e.deltaY < 0 && state.shorts.index === 0) {
      loadShortsFeed('', true);
      return;
    }
    const dir = e.deltaY > 0 ? 1 : -1;
    const nextIdx = state.shorts.index + dir;
    if (nextIdx >= 0 && nextIdx < state.shorts.items.length) playShortAt(nextIdx, dir);
    else if (dir > 0) {
      loadMoreShorts().then(() => {
        if (state.shorts.index + 1 < state.shorts.items.length) playShortAt(state.shorts.index + 1, 1);
      });
    }
  }, { passive: false });
}

if (shortPrevBtn) shortPrevBtn.addEventListener('click', () => {
  if (state.shorts.index > 0) playShortAt(state.shorts.index - 1, -1);
});
if (shortNextBtn) shortNextBtn.addEventListener('click', () => {
  if (state.shorts.index + 1 < state.shorts.items.length) playShortAt(state.shorts.index + 1, 1);
  else loadMoreShorts().then(() => {
    if (state.shorts.index + 1 < state.shorts.items.length) playShortAt(state.shorts.index + 1, 1);
  });
});
if (shortAutoScrollBtn) {
  shortAutoScrollBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    state.shorts.autoScroll = !state.shorts.autoScroll;
    updateShortAutoScrollUI();
    try { localStorage.setItem('qelora_shorts_autoscroll', state.shorts.autoScroll ? '1' : '0'); } catch (err) {}
    showToast(state.shorts.autoScroll ? 'Auto-scroll: On' : 'Auto-scroll: Off (Loop)');
  });
}

// Settings Appearance Segmented Control (Auto / Light / Dark)
document.querySelectorAll('#themeSegmented .theme-seg-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const val = btn.dataset.themeVal;
    if (val) applyTheme(val, true);
  });
});

if (shortMuteBtn) {
  shortMuteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    state.shorts.muted = !state.shorts.muted;
    if (shortVideoEl) shortVideoEl.muted = state.shorts.muted;
    if (shortSoundOnIcon) shortSoundOnIcon.style.display = state.shorts.muted ? 'none' : 'block';
    if (shortSoundOffIcon) shortSoundOffIcon.style.display = state.shorts.muted ? 'block' : 'none';
    shortMuteBtn.classList.add('reveal');
    clearTimeout(shortMuteBtn._revealTimer);
    shortMuteBtn._revealTimer = setTimeout(() => shortMuteBtn.classList.remove('reveal'), 1200);
    syncNativeLyricsClock(true);
  });
}

if (shortLikeBtn) {
  shortLikeBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const clip = state.shorts.items[state.shorts.index];
    if (!clip) return;
    await toggleLike(clip);
    shortLikeBtn.classList.toggle('liked', isTrackLiked(clip.id));
  });
}

if (shortFullSongBtn) {
  shortFullSongBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const clip = state.shorts.items[state.shorts.index];
    if (!clip) return;
    pauseShortsPlayer();
    const q = `${clip.title} ${clip.artist && clip.artist !== 'Short Highlight' ? clip.artist : ''} full song`.trim();
    searchAndPlay(q, 'FROM SHORTS');
  });
}

function openCurrentShortArtist(e) {
  e.stopPropagation();
  const clip = state.shorts.items[state.shorts.index];
  if (!clip) return;
  const artistName = clip.artist && clip.artist !== 'Short Highlight' ? clip.artist : clip.title.split('|')[0].trim();
  pauseShortsPlayer();
  openArtistView(artistName, clip.thumbnail);
}
if (shortArtistBtn) shortArtistBtn.addEventListener('click', openCurrentShortArtist);
if (shortMetaArtist) shortMetaArtist.addEventListener('click', openCurrentShortArtist);

// =============================================================================
// Audio Output Device Picker Dropdown (AirPods, Earphones, Speakers, Bluetooth)
// =============================================================================
function getOutputIconSvg(type) {
  if (type === 'airpods' || type === 'bluetooth') {
    return `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 6.5l11 11L12 23V1l5.5 5.5-11 11"/></svg>`;
  }
  if (type === 'headphones') {
    return `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><circle cx="12" cy="14" r="4"/><line x1="12" y1="6" x2="12.01" y2="6"/></svg>`;
}

function renderAudioOutputList(devices) {
  state.audioDevices = Array.isArray(devices) ? devices : [];
  if (!audioOutputList) return;
  if (state.audioDevices.length === 0) {
    audioOutputList.innerHTML = `<div class="setting-sub">Using system default audio output.</div>`;
    return;
  }
  audioOutputList.innerHTML = state.audioDevices.map(dev => `
    <button class="output-device-row ${dev.isDefault ? 'active' : ''}" data-dev-id="${escapeHtml(String(dev.id))}" data-dev-name="${escapeHtml(dev.name)}">
      ${getOutputIconSvg(dev.type)}
      <span class="output-device-name">${escapeHtml(dev.name)}</span>
      ${dev.isDefault ? '<span class="output-device-check">✓</span>' : ''}
    </button>
  `).join('');

  audioOutputList.querySelectorAll('.output-device-row').forEach(btn => {
    btn.addEventListener('click', () => {
      selectAudioOutputDevice(btn.dataset.devId, btn.dataset.devName);
    });
  });
}

window.onNativeAudioDevices = function(devices) {
  renderAudioOutputList(devices);
};

async function requestAudioDevices() {
  // 1. Native macOS CoreAudio
  try {
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.qeloraAudio) {
      window.webkit.messageHandlers.qeloraAudio.postMessage({ action: 'list' });
      return;
    }
  } catch (e) {}

  // 2. Native Android AudioManager
  try {
    if (isAndroidRuntime() && typeof window.AndroidBridge.getAudioDevices === 'function') {
      const json = window.AndroidBridge.getAudioDevices();
      const parsed = JSON.parse(json || '[]');
      renderAudioOutputList(parsed);
      return;
    }
  } catch (e) {}

  // 3. Standard Web Audio Output fallback
  try {
    if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
      const list = await navigator.mediaDevices.enumerateDevices();
      const outs = list.filter(d => d.kind === 'audiooutput').map((d, i) => ({
        id: d.deviceId,
        name: d.label || (i === 0 ? 'System Default Speaker' : `Audio Output ${i + 1}`),
        type: /airpod|buds|bluetooth/i.test(d.label) ? 'airpods' : (/headphone|earphone/i.test(d.label) ? 'headphones' : 'speaker'),
        isDefault: d.deviceId === (audio.sinkId || 'default') || (i === 0 && !audio.sinkId)
      }));
      renderAudioOutputList(outs);
      return;
    }
  } catch (e) {}
  renderAudioOutputList([{ id: 'default', name: 'System Default Output', type: 'speaker', isDefault: true }]);
}

async function selectAudioOutputDevice(id, name) {
  try {
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.qeloraAudio) {
      window.webkit.messageHandlers.qeloraAudio.postMessage({ action: 'select', id: Number(id) });
      showToast(`Output: ${name}`);
      closeAudioOutputPopover();
      return;
    }
  } catch (e) {}

  try {
    if (isAndroidRuntime() && typeof window.AndroidBridge.selectAudioDevice === 'function') {
      window.AndroidBridge.selectAudioDevice(Number(id));
      requestAudioDevices();
      showToast(`Output: ${name}`);
      closeAudioOutputPopover();
      return;
    }
  } catch (e) {}

  try {
    if (typeof audio.setSinkId === 'function') {
      await audio.setSinkId(id);
      requestAudioDevices();
      showToast(`Output: ${name}`);
      closeAudioOutputPopover();
      return;
    }
  } catch (e) {}
  showToast(`Switched output to ${name}`);
  closeAudioOutputPopover();
}

function closeAudioOutputPopover() {
  if (audioOutputPopover) audioOutputPopover.style.display = 'none';
  if (audioOutputBtn) audioOutputBtn.classList.remove('active');
}

function toggleAudioOutputPopover(e) {
  if (e) e.stopPropagation();
  if (!audioOutputPopover) return;
  const open = audioOutputPopover.style.display !== 'none';
  if (open) {
    closeAudioOutputPopover();
  } else {
    audioOutputPopover.style.display = 'flex';
    if (audioOutputBtn) audioOutputBtn.classList.add('active');
    requestAudioDevices();
  }
}

if (audioOutputBtn) audioOutputBtn.addEventListener('click', toggleAudioOutputPopover);
if (topAudioOutputBtn) topAudioOutputBtn.addEventListener('click', toggleAudioOutputPopover);
if (refreshAudioDevicesBtn) refreshAudioDevicesBtn.addEventListener('click', requestAudioDevices);
document.addEventListener('click', (e) => {
  if (audioOutputPopover && audioOutputPopover.style.display !== 'none') {
    if (!e.target.closest('#audioOutputPopover') && !e.target.closest('#audioOutputBtn') && !e.target.closest('#topAudioOutputBtn')) {
      closeAudioOutputPopover();
    }
  }
});

// =============================================================================
// Offline Pure-JS ISO/IEC 18004 QR Code SVG Generator (Versions 1-6, ECC-L)
// =============================================================================
function generateQrSvg(text) {
  const bytes = Array.from(new TextEncoder().encode(String(text || '')));
  // [version, size, dataCodewords, ecCodewords, alignmentCoords]
  const SPECS = [
    [1, 21, 19, 7, []],
    [2, 25, 34, 10, [6, 18]],
    [3, 29, 55, 15, [6, 22]],
    [4, 33, 80, 20, [6, 26]],
    [5, 37, 108, 26, [6, 30]],
    [6, 41, 136, 36, [6, 34]]
  ];
  const spec = SPECS.find(s => bytes.length <= s[2] - 2) || SPECS[SPECS.length - 1];
  const [, N, dataCap, ecLen, alignPos] = spec;

  // GF(256) tables (poly 0x11d)
  const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x; LOG[x] = i;
    x = (x << 1) ^ (x & 128 ? 0x11d : 0);
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  const gfMul = (a, b) => (a && b) ? EXP[LOG[a] + LOG[b]] : 0;

  // Encode byte-mode bit stream
  const bits = [];
  const pushBits = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  bytes.forEach(b => pushBits(b, 8));
  const totalDataBits = dataCap * 8;
  for (let i = 0; i < 4 && bits.length < totalDataBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let cw = 0;
    for (let j = 0; j < 8; j++) cw = (cw << 1) | bits[i + j];
    codewords.push(cw);
  }
  const pads = [0xec, 0x11];
  for (let p = 0; codewords.length < dataCap; p++) codewords.push(pads[p & 1]);

  // Reed-Solomon generator polynomial of degree ecLen
  let gen = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j];
      next[j + 1] ^= gfMul(gen[j], EXP[i]);
    }
    gen = next;
  }
  const rem = new Array(ecLen).fill(0);
  for (const cw of codewords) {
    const factor = cw ^ rem.shift();
    rem.push(0);
    for (let i = 0; i < ecLen; i++) rem[i] ^= gfMul(gen[i + 1], factor);
  }
  const allCodewords = [...codewords, ...rem];

  // Matrix & reserved mask
  const mat = Array.from({ length: N }, () => new Uint8Array(N));
  const res = Array.from({ length: N }, () => new Uint8Array(N));
  const setM = (r, c, v) => { if (r >= 0 && r < N && c >= 0 && c < N) { mat[r][c] = v ? 1 : 0; res[r][c] = 1; } };

  // Finder patterns + separators
  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr, c = c0 + dc;
        if (r < 0 || r >= N || c < 0 || c >= N) continue;
        const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark = inBox && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setM(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, N - 7);
  drawFinder(N - 7, 0);

  // Alignment patterns (V2+)
  for (const ar of alignPos) {
    for (const ac of alignPos) {
      if (res[ar][ac]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setM(ar + dr, ac + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < N - 8; i++) {
    setM(6, i, i % 2 === 0);
    setM(i, 6, i % 2 === 0);
  }

  // Reserve format info + dark module
  for (let i = 0; i < 9; i++) { res[8][i] = 1; res[i][8] = 1; }
  for (let i = 0; i < 8; i++) { res[8][N - 1 - i] = 1; res[N - 1 - i][8] = 1; }
  setM(N - 8, 8, 1);

  // Place data bits in standard upward/downward zigzag + apply Mask 0 ((r+c)%2 === 0)
  let bitIdx = 0;
  let upward = true;
  for (let col = N - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < N; i++) {
      const r = upward ? (N - 1 - i) : i;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (res[r][c]) continue;
        const byteVal = allCodewords[bitIdx >> 3] || 0;
        const b = (byteVal >> (7 - (bitIdx & 7))) & 1;
        bitIdx++;
        mat[r][c] = b ^ (((r + c) & 1) === 0 ? 1 : 0);
      }
    }
    upward = !upward;
  }

  // Write ECC-L Mask-0 Format Information (0b111011111000100)
  const fmt = 0b111011111000100;
  const fbit = (i) => (fmt >> i) & 1;
  for (let i = 0; i <= 5; i++) mat[8][i] = fbit(14 - i);
  mat[8][7] = fbit(8); mat[8][8] = fbit(7); mat[7][8] = fbit(6);
  for (let i = 0; i <= 5; i++) mat[5 - i][8] = fbit(5 - i);
  for (let i = 0; i <= 6; i++) mat[N - 1 - i][8] = fbit(14 - i);
  for (let i = 0; i <= 7; i++) mat[8][N - 8 + i] = fbit(7 - i);

  // Render crisp SVG path with 4-module quiet zone
  let pathD = '';
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (mat[r][c]) pathD += `M${c + 4},${r + 4}h1v1h-1z`;
    }
  }
  const view = N + 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${view} ${view}" shape-rendering="crispEdges"><rect width="${view}" height="${view}" fill="#ffffff"/><path d="${pathD}" fill="#111114"/></svg>`;
}

// =============================================================================
// QELORA Connect — Spotify Connect–Style Remote Playback (QR + Bluetooth + LAN)
// =============================================================================
let hostSse = null;
let remotePollTimer = null;
let lastHostSyncAt = 0;
let currentHostPairUrl = '';
const discoveredBleDevices = new Map(); // address -> { deviceName, bleAddress, ip, port, token, via: 'bluetooth' }

function syncHostPlaybackToRemote(force = false) {
  if (state.remoteTarget) return;
  const now = Date.now();
  if (!force && now - lastHostSyncAt < 1800) return;
  lastHostSyncAt = now;
  const payload = {
    track: state.currentTrack,
    isPlaying: state.isPlaying,
    currentTime: getCurrentPlaybackTime(),
    duration: getTrackDuration(),
    volume: state.volume,
    shuffleMode: state.shuffleMode,
    repeatMode: state.repeatMode
  };
  fetch('/api/remote/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).catch(() => {});
}

function executeIncomingRemoteCommand(cmd) {
  if (!cmd) return;
  const type = typeof cmd === 'string' ? cmd : cmd.type;
  if (type === 'toggle') togglePlayPause();
  else if (type === 'play') { if (!state.isPlaying) togglePlayPause(); }
  else if (type === 'pause') { if (state.isPlaying) togglePlayPause(); }
  else if (type === 'next') playNextTrack(false);
  else if (type === 'prev') playPrevTrack();
  else if (type === 'seek' && typeof cmd.value === 'number') commitSeek(cmd.value);
  else if (type === 'volume' && typeof cmd.value === 'number') setVolume(cmd.value, true);
  else if (type === 'vol+') setVolume(state.volume + 0.08, true);
  else if (type === 'vol-') setVolume(state.volume - 0.08, true);
  else if (type === 'like' && state.currentTrack) toggleLike(state.currentTrack);
  else if (type === 'playTrack' && cmd.track && cmd.track.id) {
    playTrack(cmd.track, Array.isArray(cmd.queue) ? cmd.queue : null, { localOnly: true });
  }
  setTimeout(() => syncHostPlaybackToRemote(true), 120);
}

// Bluetooth direct remote command receiver (from macOS CoreBluetooth or Android BLE)
window.onBluetoothRemoteCommand = function(rawStr) {
  try {
    const trimmed = String(rawStr || '').trim();
    if (trimmed.startsWith('{')) executeIncomingRemoteCommand(JSON.parse(trimmed));
    else executeIncomingRemoteCommand({ type: trimmed });
  } catch (e) {}
};

window.onNativeBleStatus = function(status) {
  if (!connectBleStatusText) return;
  const labels = {
    advertising: 'QR Code & Bluetooth Active · Discoverable nearby',
    poweredOn: 'QR Code & Bluetooth Ready',
    standby: 'QR & Wi-Fi Ready · Bluetooth off until enabled',
    poweredOff: 'QR Code & Wi-Fi Ready · Turn on Bluetooth for BLE discovery',
    unauthorized: 'QR Code & Wi-Fi Ready · Allow Bluetooth in Settings for BLE'
  };
  connectBleStatusText.textContent = labels[status] || 'QR & Wi-Fi Ready';
  const bleBtn = document.getElementById('enableBleHostBtn');
  if (bleBtn) {
    bleBtn.style.display = (status === 'standby' && window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.qeloraBluetooth) ? 'inline-flex' : 'none';
  }
};

const enableBleHostBtn = document.getElementById('enableBleHostBtn');
if (enableBleHostBtn) {
  enableBleHostBtn.addEventListener('click', () => {
    try {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.qeloraBluetooth) {
        window.webkit.messageHandlers.qeloraBluetooth.postMessage({ action: 'start' });
        enableBleHostBtn.style.display = 'none';
        showToast('Bluetooth pairing enabled');
      }
    } catch (e) {}
  });
}

window.onNativeBleDeviceFound = function(deviceObj) {
  if (!deviceObj || !deviceObj.bleAddress) return;
  discoveredBleDevices.set(deviceObj.bleAddress, { ...deviceObj, via: 'bluetooth' });
  renderNearbyDevicesList(lastLanDevices);
};

function startHostRemoteListener() {
  if (hostSse) return;
  try {
    hostSse = new EventSource('/api/remote/events?role=host');
    hostSse.addEventListener('command', (ev) => {
      try { executeIncomingRemoteCommand(JSON.parse(ev.data)); } catch (e) {}
    });
    hostSse.addEventListener('remotes', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (connectActiveDot) connectActiveDot.style.opacity = d.count > 0 ? '1' : '';
      } catch (e) {}
    });
  } catch (e) {}
  setInterval(() => {
    if (state.isPlaying && !state.remoteTarget) syncHostPlaybackToRemote(false);
  }, 2000);
}

async function openConnectModal(defaultTab = 'host') {
  if (!connectModalBackdrop) return;
  connectModalBackdrop.style.display = 'flex';
  switchConnectTab(isAndroidRuntime() && defaultTab === 'host' ? 'remote' : defaultTab);
  loadHostConnectInfo();
  if (connectRemotePane && connectRemotePane.style.display !== 'none') {
    scanNearbyDevices();
  }
}

function closeConnectModal() {
  if (connectModalBackdrop) connectModalBackdrop.style.display = 'none';
}

function switchConnectTab(tab) {
  const isHost = tab === 'host';
  if (connectTabHost) connectTabHost.classList.toggle('active', isHost);
  if (connectTabRemote) connectTabRemote.classList.toggle('active', !isHost);
  if (connectHostPane) connectHostPane.style.display = isHost ? 'flex' : 'none';
  if (connectRemotePane) connectRemotePane.style.display = isHost ? 'none' : 'flex';
  if (!isHost) scanNearbyDevices();
}

async function loadHostConnectInfo() {
  try {
    const res = await fetch('/api/remote/info', { cache: 'no-store' });
    const info = await res.json();
    currentHostPairUrl = info.pairUrl || '';
    if (connectPairCode) connectPairCode.textContent = info.pairCode || '------';
    if (connectLanUrl) connectLanUrl.textContent = info.pairUrl || `http://${info.ip}:${info.port}/remote`;
    if (connectQrBox && currentHostPairUrl) {
      connectQrBox.innerHTML = generateQrSvg(currentHostPairUrl);
    }
    try {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.qeloraBluetooth) {
        window.webkit.messageHandlers.qeloraBluetooth.postMessage({ action: 'updateInfo', payload: JSON.stringify(info) });
      }
    } catch (e) {}
  } catch (e) {}
}

let lastLanDevices = [];

function renderNearbyDevicesList(lanDevices) {
  lastLanDevices = Array.isArray(lanDevices) ? lanDevices : [];
  if (!nearbyDevicesList) return;
  const merged = [];
  const seenKey = new Set();

  lastLanDevices.forEach(d => {
    const key = `${d.ip}:${d.port}`;
    seenKey.add(key);
    merged.push({ ...d, via: 'wifi' });
  });
  discoveredBleDevices.forEach(d => {
    const key = d.ip ? `${d.ip}:${d.port}` : d.bleAddress;
    if (!seenKey.has(key)) {
      seenKey.add(key);
      merged.push(d);
    }
  });

  if (merged.length === 0) {
    nearbyDevicesList.innerHTML = `<div class="setting-sub">No nearby devices found yet. Keep QELORA open on both devices on the same Wi-Fi or Bluetooth, or enter the IP below.</div>`;
    return;
  }

  nearbyDevicesList.innerHTML = merged.map((d, idx) => `
    <div class="nearby-device-row">
      <div class="nearby-device-meta">
        <div class="nearby-device-name">${escapeHtml(d.deviceName || 'QELORA Device')}</div>
        <div class="nearby-device-sub">${d.via === 'bluetooth' ? 'Bluetooth LE' : `Wi-Fi · ${escapeHtml(d.ip || '')}`}</div>
      </div>
      <button class="accent-pill-btn compact connect-discovered-btn" data-idx="${idx}">Connect</button>
    </div>
  `).join('');

  nearbyDevicesList.querySelectorAll('.connect-discovered-btn').forEach(btn => {
    const dev = merged[parseInt(btn.dataset.idx, 10)];
    if (!dev) return;
    btn.addEventListener('click', () => {
      if (dev.ip) {
        connectToRemoteTarget({
          mode: 'lan',
          deviceName: dev.deviceName || dev.ip,
          baseUrl: `http://${dev.ip}:${dev.port || 54321}`,
          token: dev.token || dev.pairCode || ''
        });
      } else if (dev.bleAddress) {
        connectToRemoteTarget({
          mode: 'ble',
          deviceName: dev.deviceName || 'Bluetooth QELORA',
          bleAddress: dev.bleAddress
        });
      }
    });
  });
}

async function scanNearbyDevices() {
  if (nearbyDevicesList) nearbyDevicesList.innerHTML = `<div class="setting-sub">Scanning Wi-Fi &amp; Bluetooth...</div>`;
  try {
    if (isAndroidRuntime() && typeof window.AndroidBridge.startBleScan === 'function') {
      window.AndroidBridge.startBleScan();
    }
  } catch (e) {}
  try {
    const res = await fetch('/api/remote/discover', { cache: 'no-store' });
    const data = await res.json();
    renderNearbyDevicesList(data.devices || []);
  } catch (e) {
    renderNearbyDevicesList([]);
  }
}

function connectToRemoteTarget(target) {
  disconnectRemoteTarget(false);
  // Pause local audio so only the remote device plays!
  if (!audio.paused) audio.pause();
  state.remoteTarget = target;
  if (remoteActiveBanner) remoteActiveBanner.style.display = 'flex';
  if (remoteBannerText) {
    remoteBannerText.textContent = `Controlling ${target.deviceName} (${target.mode === 'ble' ? 'Bluetooth' : 'Wi-Fi'})`;
  }
  if (connectDevicesBtn) connectDevicesBtn.classList.add('active');
  closeConnectModal();
  showToast(`Connected to ${target.deviceName}`);

  if (target.mode === 'ble' && isAndroidRuntime() && typeof window.AndroidBridge.connectBleDevice === 'function') {
    try { window.AndroidBridge.connectBleDevice(target.bleAddress); } catch (e) {}
    return;
  }

  const pollRemote = async () => {
    if (!state.remoteTarget || state.remoteTarget.mode !== 'lan') return;
    try {
      const res = await fetch(`${state.remoteTarget.baseUrl}/api/remote/state`, { cache: 'no-store' });
      const st = await res.json();
      if (st && st.track) {
        state.currentTrack = st.track;
        setArtworkImage(playerCoverImg, getSafeThumb(st.track, 0));
        if (playerTitle) playerTitle.textContent = st.track.title || 'Remote Track';
        if (playerArtist) playerArtist.textContent = st.track.artist || '';
        const dur = Number(st.duration || st.track.duration || 0);
        const cur = Number(st.currentTime || 0);
        if (totalTimeLabel) totalTimeLabel.textContent = formatDuration(dur);
        if (npTotalTime) npTotalTime.textContent = formatDuration(dur);
        if (dur > 0 && !isScrubberDragging) updateScrubberVisuals(cur / dur, cur);
        updateNowPlayingView();
      }
      if (typeof st.isPlaying === 'boolean') {
        state.isPlaying = st.isPlaying;
        updatePlayPauseUI(st.isPlaying);
      }
    } catch (e) {}
  };
  pollRemote();
  remotePollTimer = setInterval(pollRemote, 1200);
}

function disconnectRemoteTarget(notify = true) {
  if (remotePollTimer) { clearInterval(remotePollTimer); remotePollTimer = null; }
  const prev = state.remoteTarget;
  state.remoteTarget = null;
  if (remoteActiveBanner) remoteActiveBanner.style.display = 'none';
  if (connectDevicesBtn) connectDevicesBtn.classList.remove('active');
  if (prev && prev.mode === 'ble' && isAndroidRuntime() && typeof window.AndroidBridge.disconnectBle === 'function') {
    try { window.AndroidBridge.disconnectBle(); } catch (e) {}
  }
  if (notify && prev) showToast(`Disconnected from ${prev.deviceName}`);
}

function sendRemoteCommand(type, extra = {}) {
  const target = state.remoteTarget;
  if (!target) return;
  if (target.mode === 'ble' && isAndroidRuntime() && typeof window.AndroidBridge.sendBleCommand === 'function') {
    const payload = Object.keys(extra).length > 0 ? JSON.stringify({ type, ...extra }) : type;
    try { window.AndroidBridge.sendBleCommand(payload); } catch (e) {}
    return;
  }
  if (target.mode === 'lan' && target.baseUrl) {
    fetch(`${target.baseUrl}/api/remote/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: target.token || '', type, ...extra })
    }).catch(() => showToast('Remote device unreachable'));
  }
}

if (connectDevicesBtn) connectDevicesBtn.addEventListener('click', () => openConnectModal('host'));
if (topConnectBtn) topConnectBtn.addEventListener('click', () => openConnectModal('host'));
if (settingsOpenConnectBtn) settingsOpenConnectBtn.addEventListener('click', () => openConnectModal('host'));
if (closeConnectModalBtn) closeConnectModalBtn.addEventListener('click', closeConnectModal);
if (connectModalBackdrop) {
  connectModalBackdrop.addEventListener('click', (e) => {
    if (e.target === connectModalBackdrop) closeConnectModal();
  });
}
if (connectTabHost) connectTabHost.addEventListener('click', () => switchConnectTab('host'));
if (connectTabRemote) connectTabRemote.addEventListener('click', () => switchConnectTab('remote'));
if (connectScanBtn) connectScanBtn.addEventListener('click', scanNearbyDevices);
if (disconnectRemoteBannerBtn) disconnectRemoteBannerBtn.addEventListener('click', () => disconnectRemoteTarget(true));

if (copyRemoteUrlBtn) {
  copyRemoteUrlBtn.addEventListener('click', async () => {
    if (!currentHostPairUrl) return;
    try {
      await navigator.clipboard.writeText(currentHostPairUrl);
      showToast('Copied pairing link');
    } catch (e) {
      showToast(currentHostPairUrl);
    }
  });
}

if (manualConnectBtn) {
  manualConnectBtn.addEventListener('click', async () => {
    let rawHost = remoteHostInput ? remoteHostInput.value.trim() : '';
    let code = remoteCodeInput ? remoteCodeInput.value.trim() : '';

    // Allow connecting with JUST the 6-digit Pair Code via automatic LAN discovery!
    if (!rawHost && code) {
      showToast('Finding device with pair code...');
      try {
        const res = await fetch('/api/remote/discover', { cache: 'no-store' });
        const data = await res.json();
        const match = (data.devices || []).find(d => String(d.pairCode || '') === code || String(d.token || '') === code);
        if (match) {
          const baseUrl = match.baseUrl || `http://${match.ip}:${match.port || 54321}`;
          connectToRemoteTarget({ mode: 'lan', deviceName: match.deviceName || match.ip, baseUrl, token: match.token || code });
          return;
        }
        return showToast('No QELORA device found with that code on Wi-Fi');
      } catch (e) {
        return showToast('Could not scan local Wi-Fi');
      }
    }

    if (!rawHost) return showToast('Enter 6-digit pair code, IP, or scan QR');
    connectFromRawQrOrHost(rawHost, code);
  });
}

function connectFromRawQrOrHost(rawHost, fallbackCode = '') {
  let code = fallbackCode || '';
  let baseUrl = rawHost;
  try {
    if (rawHost.startsWith('qelora://')) {
      const u = new URL(rawHost.replace('qelora://', 'http://'));
      const h = u.searchParams.get('host') || '';
      if (!h) return showToast('Invalid QELORA QR link');
      baseUrl = h.startsWith('http') ? h : `http://${h}`;
      code = u.searchParams.get('token') || u.searchParams.get('code') || code;
    } else if (rawHost.startsWith('http://') || rawHost.startsWith('https://')) {
      const u = new URL(rawHost);
      baseUrl = `${u.protocol}//${u.host}`;
      if (!code && u.searchParams.get('token')) code = u.searchParams.get('token');
    } else {
      baseUrl = `http://${rawHost.includes(':') ? rawHost : rawHost + ':54321'}`;
    }
  } catch (e) {
    return showToast('Invalid IP or QR link');
  }
  connectToRemoteTarget({ mode: 'lan', deviceName: baseUrl.replace(/^https?:\/\//, ''), baseUrl, token: code });
}

window.connectFromDeepLink = function(host, token) {
  if (!host) return;
  connectFromRawQrOrHost(host, token || '');
};

// In-App Camera QR Scanner (Zero External Browser!)
const inAppQrScanBtn = document.getElementById('inAppQrScanBtn');
const qrScannerBox = document.getElementById('qrScannerBox');
const qrScannerVideo = document.getElementById('qrScannerVideo');
const stopQrScanBtn = document.getElementById('stopQrScanBtn');
let qrCameraStream = null;
let qrScanRaf = null;

function stopInAppQrScanner() {
  if (qrScanRaf) { cancelAnimationFrame(qrScanRaf); qrScanRaf = null; }
  if (qrCameraStream) {
    try { qrCameraStream.getTracks().forEach(t => t.stop()); } catch (e) {}
    qrCameraStream = null;
  }
  if (qrScannerVideo) qrScannerVideo.srcObject = null;
  if (qrScannerBox) qrScannerBox.style.display = 'none';
}

async function startInAppQrScanner() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return showToast('Enter the 6-digit Pair Code or tap Scan');
  }
  if (typeof window.BarcodeDetector === 'undefined') {
    return showToast('Enter the 6-digit Pair Code or tap Scan');
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    qrCameraStream = stream;
    if (qrScannerVideo) {
      qrScannerVideo.srcObject = stream;
      await qrScannerVideo.play();
    }
    if (qrScannerBox) qrScannerBox.style.display = 'block';
    const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    const tick = async () => {
      if (!qrCameraStream || !qrScannerVideo) return;
      try {
        const codes = await detector.detect(qrScannerVideo);
        if (codes && codes.length > 0 && codes[0].rawValue) {
          const val = String(codes[0].rawValue).trim();
          stopInAppQrScanner();
          connectFromRawQrOrHost(val, '');
          return;
        }
      } catch (e) {}
      qrScanRaf = requestAnimationFrame(tick);
    };
    qrScanRaf = requestAnimationFrame(tick);
  } catch (e) {
    stopInAppQrScanner();
    showToast('Camera unavailable — enter the 6-digit Pair Code');
  }
}

if (inAppQrScanBtn) inAppQrScanBtn.addEventListener('click', startInAppQrScanner);
if (stopQrScanBtn) stopQrScanBtn.addEventListener('click', stopInAppQrScanner);
if (closeConnectModalBtn) closeConnectModalBtn.addEventListener('click', stopInAppQrScanner);

// =============================================================================
// Android Native Controls & Hardware Back Navigation Bridge
// =============================================================================
window.spotytubeControl = {
  togglePlayPause,
  playNextTrack: () => playNextTrack(false),
  playPrevTrack,
  openView: (v) => switchView(v, true)
};

window.handleAndroidBack = function() {
  if (connectModalBackdrop && connectModalBackdrop.style.display !== 'none') {
    closeConnectModal();
    return true;
  }
  if (audioOutputPopover && audioOutputPopover.style.display !== 'none') {
    closeAudioOutputPopover();
    return true;
  }
  if (lyricsDrawer && lyricsDrawer.classList.contains('open')) {
    lyricsDrawer.classList.remove('open');
    if (playerLyricsBtn) playerLyricsBtn.classList.remove('active');
    return true;
  }
  if (queueDrawer && queueDrawer.classList.contains('open')) {
    queueDrawer.classList.remove('open');
    if (toggleQueueBtn) toggleQueueBtn.classList.remove('active');
    return true;
  }
  if (state.activeView === 'artist') {
    switchView(state.artistReturnView || 'artists', true);
    return true;
  }
  if (state.activeView === 'now-playing') {
    switchView(state.lastNonNowPlayingView || 'home', true);
    return true;
  }
  if (state.activeView !== 'home') {
    switchView('home', true);
    return true;
  }
  return false;
};

// =============================================================================
// Application Bootstrap
// =============================================================================
async function initApp() {
  // 1. Hydrate preferences (System Auto Light/Dark & Low/Fast Start 64k default!)
  try {
    const savedTheme = localStorage.getItem('spotytube_theme');
    applyTheme(savedTheme || 'system', false);

    const savedAccent = localStorage.getItem('spotytube_accent');
    if (savedAccent) {
      applyAccentColor(savedAccent, false);
    } else if (isAndroidRuntime() && typeof window.AndroidBridge.getSystemAccentColor === 'function') {
      const sysAccent = window.AndroidBridge.getSystemAccentColor();
      if (sysAccent && /^#[0-9a-fA-F]{6}$/.test(sysAccent)) {
        applyAccentColor(sysAccent, false);
      }
    }

    const savedAmbient = localStorage.getItem('spotytube_ambient');
    applyAmbientSetting(savedAmbient !== '0', false);

    let savedQuality = localStorage.getItem('spotytube_quality');
    if (!localStorage.getItem('qelora_adaptive_hq_migrated')) {
      if (!savedQuality || savedQuality === 'low') {
        savedQuality = 'auto';
        localStorage.setItem('spotytube_quality', 'auto');
      }
      localStorage.setItem('qelora_adaptive_hq_migrated', '1');
    }
    state.currentBitrate = savedQuality || 'auto';
    if (audioBitrateSelect) audioBitrateSelect.value = state.currentBitrate;

    const savedAutoDl = localStorage.getItem('spotytube_auto_download');
    state.autoDownloadLiked = savedAutoDl !== '0';
    if (autoDownloadLikedCheckbox) autoDownloadLikedCheckbox.checked = state.autoDownloadLiked;

    const savedAutoScroll = localStorage.getItem('qelora_shorts_autoscroll');
    if (savedAutoScroll === '0') state.shorts.autoScroll = false;

    const savedVol = parseFloat(localStorage.getItem('spotytube_volume'));
    if (Number.isFinite(savedVol)) state.volume = Math.max(0, Math.min(1, savedVol));

    const savedSearches = JSON.parse(localStorage.getItem('spotytube_recent_searches') || 'null');
    if (Array.isArray(savedSearches) && savedSearches.length > 0) {
      state.recentSearches = savedSearches;
    }

    const cachedLikes = JSON.parse(localStorage.getItem('spotytube_liked_songs') || '[]');
    if (Array.isArray(cachedLikes)) state.likedSongs = cachedLikes;

    const cachedDownloads = JSON.parse(localStorage.getItem('spotytube_downloaded_songs') || '[]');
    if (Array.isArray(cachedDownloads)) state.downloadedSongs = cachedDownloads;

    const cachedHistory = JSON.parse(localStorage.getItem('spotytube_history') || '[]');
    if (Array.isArray(cachedHistory)) state.history = cachedHistory;

    const cachedArtists = JSON.parse(localStorage.getItem('qelora_followed_artists') || '[]');
    if (Array.isArray(cachedArtists)) state.followedArtists = cachedArtists;
  } catch (e) {
    applyTheme('light', false);
    state.currentBitrate = 'low';
  }

  // Render initial layout & snap icon-only navbar pill to Home cleanly
  renderPlaceholderMadeForYou();
  renderRecentSearchPills();
  renderRecentlyPlayedGrids();
  renderFollowedArtistsGrid();
  renderEffectsCards();
  setVolume(state.volume);
  requestAnimationFrame(() => updateDockGlassPill(state.activeView, false));

  // 2. Load authoritative user library from backend
  try {
    const [favsRes, histRes, downRes, disRes, artRes] = await Promise.all([
      fetch('/api/favorites'),
      fetch('/api/history'),
      fetch('/api/downloads'),
      fetch('/api/disliked'),
      fetch('/api/artists')
    ]);

    const favsData = await favsRes.json();
    const histData = await histRes.json();
    const downData = await downRes.json();
    const disData = await disRes.json();
    const artData = await artRes.json();

    if (Array.isArray(favsData)) state.likedSongs = favsData;
    if (Array.isArray(histData)) state.history = histData;
    state.downloadedSongs = Array.isArray(downData) ? downData : (downData.downloads || []);
    if (Array.isArray(disData)) state.dislikedSongs = disData;
    if (Array.isArray(artData)) state.followedArtists = artData;

    registerTracks(state.likedSongs);
    registerTracks(state.history);
    registerTracks(state.downloadedSongs);

    try {
      localStorage.setItem('spotytube_liked_songs', JSON.stringify(state.likedSongs));
      localStorage.setItem('spotytube_history', JSON.stringify(state.history));
      localStorage.setItem('spotytube_downloaded_songs', JSON.stringify(state.downloadedSongs));
      localStorage.setItem('qelora_followed_artists', JSON.stringify(state.followedArtists));
    } catch (e) {}

    renderRecentlyPlayedGrids();
    renderFollowedArtistsGrid();
    if (state.activeView === 'favourites') renderFavouritesView();
    if (state.activeView === 'downloads') renderDownloadsView();
  } catch (err) {
    console.error('Error loading library data:', err);
  }

  // Initialize Audio Output device picker & QELORA Connect host command listener
  requestAudioDevices();
  startHostRemoteListener();

  // 3. Restore last played track into player bar (paused, ready to resume at saved timestamp)
  try {
    const savedPlayback = JSON.parse(localStorage.getItem('spotytube_last_playback') || 'null');
    if (savedPlayback && savedPlayback.track && savedPlayback.track.id) {
      const t = savedPlayback.track;
      registerTrack(t);
      state.currentTrack = t;
      state.currentSourceLabel = savedPlayback.sourceLabel || 'FROM YOUR DAILY MIX';
      state.queue = Array.isArray(savedPlayback.queue) && savedPlayback.queue.length > 0 ? savedPlayback.queue : [t];
      registerTracks(state.queue);
      state.queueIndex = typeof savedPlayback.queueIndex === 'number' && savedPlayback.queueIndex >= 0 ? savedPlayback.queueIndex : 0;
      lastValidPlaybackTime = savedPlayback.currentTime || 0;

      setArtworkImage(playerCoverImg, getSafeThumb(t, 0));
      if (playerTitle) { playerTitle.textContent = t.title; playerTitle.title = t.title; }
      if (playerArtist) { playerArtist.textContent = t.artist || 'YouTube Audio'; playerArtist.title = t.artist || ''; }
      if (totalTimeLabel) totalTimeLabel.textContent = formatDuration(t.duration);
      if (npTotalTime) npTotalTime.textContent = formatDuration(t.duration);

      if (t.duration > 0 && lastValidPlaybackTime > 0) {
        updateScrubberVisuals(Math.min(1, lastValidPlaybackTime / t.duration), lastValidPlaybackTime);
      } else {
        updateScrubberVisuals(0, 0);
      }

      updateLikeBtnState(isTrackLiked(t.id));
      updatePlayerDownloadBtnState();
      updateQueueUI();
      updateNowPlayingView();
      updateAmbientAura(t.id, t.thumbnail);
    }
  } catch (e) {}

  // 4. Load fresh personalized Home recommendations dynamically on every app launch
  loadHomeRecommendations('made_for_you', true);
}

initApp();
