const fileInput = document.querySelector('#fileInput');
const uploadPanel = document.querySelector('#uploadPanel');
const toast = document.querySelector('#toast');
const dialog = document.querySelector('#resultsDialog');
const resultsBody = document.querySelector('#resultsBody');
const API_BASE_URL = window.HAZARDHAWK_API_URL || 'http://127.0.0.1:8000';
const MAX_PHOTO_BYTES = 20 * 1024 * 1024;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const MAX_VIDEO_SECONDS = 90;
const MAX_VIDEO_FRAMES = 6;
let toastTimer;
let activePreviewUrls = [];
let currentVideoResults = null;
let currentVideoPreviewUrl = null;

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
}

function setDialogHeading(label, title) {
  document.querySelector('#dialogEyebrow').textContent = label;
  document.querySelector('#dialogTitle').textContent = title;
}

function clearPreviewUrls() {
  activePreviewUrls.forEach((url) => URL.revokeObjectURL(url));
  activePreviewUrls = [];
}

function beginProgress(label, title, estimatedMs, caption, laterCaption) {
  setDialogHeading(label, title);
  resultsBody.innerHTML = `<div class="progress-card"><div class="progress-heading"><strong>${title}</strong><span id="progressEta">About ${Math.ceil(estimatedMs / 1000)} sec</span></div><div class="progress-track" role="progressbar" aria-label="Estimated review progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span id="progressFill"></span></div><div class="progress-caption" id="progressCaption">${caption}</div></div>`;
  if (!dialog.open) dialog.showModal();
  const progressTrack = resultsBody.querySelector('.progress-track');
  const progressFill = resultsBody.querySelector('#progressFill');
  const progressEta = resultsBody.querySelector('#progressEta');
  const progressCaption = resultsBody.querySelector('#progressCaption');
  const started = Date.now();
  const timer = setInterval(() => {
    const elapsed = Date.now() - started;
    const percent = Math.min(94, Math.floor((elapsed / estimatedMs) * 94));
    progressFill.style.width = `${percent}%`;
    progressTrack.setAttribute('aria-valuenow', String(percent));
    if (elapsed < estimatedMs) progressEta.textContent = `About ${Math.ceil((estimatedMs - elapsed) / 1000)} sec left`;
    else {
      progressEta.textContent = 'Taking a little longer…';
      progressCaption.textContent = laterCaption;
    }
  }, 250);

  return {
    setCaption(message) { progressCaption.textContent = message; },
    complete(message) {
      clearInterval(timer);
      progressFill.style.width = '100%';
      progressTrack.setAttribute('aria-valuenow', '100');
      progressEta.textContent = 'All done';
      progressCaption.textContent = message;
    },
    stop() { clearInterval(timer); },
  };
}

function friendlyError(error) {
  if (window.location.protocol === 'file:') return 'Open HazardHawk at http://localhost:5173 to start your review.';
  if (error.message === 'Failed to fetch') return 'The inspection service isn’t responding. Start the HazardHawk API and Ollama, then try again.';
  return error.message || 'The review couldn’t be completed. Please try again.';
}

function showError(error, label, title) {
  setDialogHeading(label, title);
  const message = document.createElement('div');
  message.className = 'result-error';
  message.textContent = friendlyError(error);
  resultsBody.replaceChildren(message);
  if (!dialog.open) dialog.showModal();
  showToast('The review couldn’t be completed. Please try again.');
}

function createResultCard(result, source = {}) {
  const card = document.createElement('article');
  card.className = 'result-photo';

  if (source.videoUrl) {
    const preview = document.createElement('video');
    preview.className = 'video-result-preview';
    preview.controls = true;
    preview.playsInline = true;
    preview.preload = 'metadata';
    preview.src = source.videoUrl;
    preview.setAttribute('aria-label', `Reviewed video: ${result.filename || 'site video'}`);
    card.append(preview);
  } else if (source.image) {
    const preview = document.createElement('img');
    preview.className = 'photo-preview';
    preview.src = URL.createObjectURL(source.image);
    preview.alt = `Uploaded photo: ${result.filename || 'site image'}`;
    activePreviewUrls.push(preview.src);
    card.append(preview);
  }

  const details = document.createElement('div');
  details.className = 'result-details';
  const title = document.createElement('h3');
  title.textContent = result.filename || 'Uploaded media';
  details.append(title);

  const analysis = typeof result.analysis === 'string'
    ? { summary: result.analysis, findings: [] }
    : result.analysis || {};
  if (analysis.summary) {
    const summary = document.createElement('p');
    summary.className = 'analysis-summary';
    summary.textContent = analysis.summary;
    details.append(summary);
  }

  const findings = Array.isArray(analysis.findings) ? analysis.findings : [];
  if (findings.length) {
    const list = document.createElement('ul');
    list.className = 'finding-list';
    findings.forEach((finding) => {
      const item = document.createElement('li');
      const heading = document.createElement('div');
      heading.className = 'finding-heading';
      const category = document.createElement('strong');
      category.textContent = finding.category || 'Potential hazard';
      const severity = document.createElement('span');
      const level = ['high', 'medium', 'low'].includes(String(finding.severity).toLowerCase())
        ? String(finding.severity).toLowerCase()
        : 'unknown';
      severity.className = `severity-badge severity-${level}`;
      severity.textContent = level.toUpperCase();
      heading.append(category, severity);
      item.append(heading);

      const description = document.createElement('p');
      description.textContent = finding.description || 'Take a closer look at this area.';
      item.append(description);
      if (finding.location) {
        const location = document.createElement('small');
        location.textContent = finding.location;
        item.append(location);
      }
      list.append(item);
    });
    details.append(list);
  } else if (analysis.structured === false) {
    const note = document.createElement('p');
    note.className = 'analysis-summary';
    note.textContent = 'The AI couldn’t organize this review into specific findings. Read the summary above and check the media yourself.';
    details.append(note);
  } else {
    const clear = document.createElement('p');
    clear.className = 'analysis-summary';
    clear.textContent = 'No visible hazards or defects were flagged. Give the area a quick look yourself, too.';
    details.append(clear);
  }

  card.append(details);
  return card;
}

function showVideoFindings(results, previewUrl) {
  currentVideoResults = results;
  currentVideoPreviewUrl = previewUrl;
  setDialogHeading('VIDEO REVIEW', 'Your inspection');
  const cards = results.map((result) => createResultCard(result, { videoUrl: previewUrl }));
  const actions = document.createElement('div');
  actions.className = 'video-review-actions';
  const nextButton = document.createElement('button');
  nextButton.type = 'button';
  nextButton.className = 'next-button';
  nextButton.textContent = 'Next';
  nextButton.addEventListener('click', showMockVideo);
  actions.append(nextButton);
  resultsBody.replaceChildren(...cards, actions);
}

function showMockVideo() {
  setDialogHeading('MOCK VISUALIZATION', 'Hazards in view');
  const demo = document.createElement('section');
  demo.className = 'demo-visualization';

  const heading = document.createElement('div');
  heading.className = 'demo-visualization-heading';
  const badge = document.createElement('span');
  badge.className = 'demo-badge';
  badge.textContent = 'MOCK DEMO · 7 FLAGS';
  heading.append(badge);

  const note = document.createElement('p');
  note.className = 'demo-note';
  note.textContent = 'A visual example with prerecorded hazard boxes. This is not new AI output.';

  const video = document.createElement('video');
  video.className = 'demo-video';
  video.controls = true;
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.autoplay = true;
  video.poster = 'assets/hazardhawk-mock-poster.jpg';
  video.src = 'assets/hazardhawk-mock-visualization.mp4';
  video.setAttribute('aria-label', 'Mock HazardHawk video showing prerecorded hazard detection overlays');

  const actions = document.createElement('div');
  actions.className = 'demo-actions';
  const backButton = document.createElement('button');
  backButton.type = 'button';
  backButton.className = 'back-button';
  backButton.textContent = 'Back to findings';
  backButton.addEventListener('click', () => {
    if (currentVideoResults && currentVideoPreviewUrl) showVideoFindings(currentVideoResults, currentVideoPreviewUrl);
  });
  actions.append(backButton);

  demo.append(heading, note, video, actions);
  resultsBody.replaceChildren(demo);
  video.play().catch(() => {});
}

function formatDuration(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${minutes}:${remainder}`;
}

function showVideoPreview(file) {
  clearPreviewUrls();
  const previewUrl = URL.createObjectURL(file);
  activePreviewUrls.push(previewUrl);
  setDialogHeading('VIDEO PREVIEW', 'Watch before analyzing');

  const card = document.createElement('div');
  card.className = 'video-preview-card';
  const player = document.createElement('video');
  player.controls = true;
  player.playsInline = true;
  player.preload = 'metadata';
  player.src = previewUrl;
  player.setAttribute('aria-label', `Preview video: ${file.name}`);

  const info = document.createElement('div');
  info.className = 'video-preview-info';
  const filename = document.createElement('strong');
  filename.textContent = file.name;
  const durationLabel = document.createElement('span');
  durationLabel.textContent = 'Loading clip details…';
  info.append(filename, durationLabel);

  const note = document.createElement('p');
  note.className = 'video-preview-note';
  note.textContent = 'Play the clip here. When you’re ready, analyze it for visible hazards and property defects.';
  const analyzeButton = document.createElement('button');
  analyzeButton.type = 'button';
  analyzeButton.className = 'analyze-button';
  analyzeButton.textContent = 'Analyze this video';
  analyzeButton.disabled = true;
  analyzeButton.addEventListener('click', () => analyzeVideo(file, previewUrl));

  const updateMetadata = () => {
    if (!Number.isFinite(player.duration) || player.duration <= 0) {
      durationLabel.textContent = 'Could not read duration';
      note.textContent = 'This clip could not be read. Try an MP4, MOV or WebM video.';
      return;
    }
    durationLabel.textContent = `${formatDuration(player.duration)} · ${player.videoWidth} × ${player.videoHeight}`;
    if (player.duration > MAX_VIDEO_SECONDS) {
      note.textContent = 'For this demo, choose a clip that’s 90 seconds or shorter.';
      return;
    }
    analyzeButton.disabled = false;
  };
  player.addEventListener('loadedmetadata', updateMetadata, { once: true });
  player.addEventListener('error', () => {
    durationLabel.textContent = 'Video format not supported';
    note.textContent = 'Try an MP4, MOV or WebM clip that plays in this browser.';
  }, { once: true });
  card.append(player, info, note, analyzeButton);
  resultsBody.replaceChildren(card);
  if (player.readyState >= 1) updateMetadata();
  if (!dialog.open) dialog.showModal();
}

function waitForVideoEvent(video, eventName) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener(eventName, onReady);
      video.removeEventListener('error', onError);
      clearTimeout(timer);
    };
    const onReady = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error('The video could not be read. Try an MP4, MOV or WebM clip.')); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('The video is taking too long to prepare. Try another clip.')); }, 12000);
    video.addEventListener(eventName, onReady, { once: true });
    video.addEventListener('error', onError, { once: true });
  });
}

async function captureVideoFrames(videoUrl) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = videoUrl;
  video.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;';
  document.body.append(video);
  try {
    if (video.readyState < 1) await waitForVideoEvent(video, 'loadedmetadata');
    if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error('The video duration could not be read. Try another clip.');
    if (video.duration > MAX_VIDEO_SECONDS) throw new Error('Choose a video that’s 90 seconds or shorter.');
    const count = Math.min(MAX_VIDEO_FRAMES, Math.max(2, Math.ceil(video.duration / 12)));
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser can’t prepare video frames. Try another browser.');
    const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const frames = [];
    for (let index = 0; index < count; index += 1) {
      const seconds = video.duration * (index + 0.5) / count;
      const seeked = waitForVideoEvent(video, 'seeked');
      video.currentTime = seconds;
      await seeked;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
      if (!blob) throw new Error('A video frame could not be prepared. Try another clip.');
      frames.push({ blob, seconds });
    }
    return frames;
  } finally {
    video.remove();
  }
}

async function inspectPhotos(images) {
  const progress = beginProgress('PHOTO REVIEW', 'Reviewing photos', images.length * 15000, 'Checking your photos for visible hazards and defects…', 'The Hawk is still looking. Larger batches can take a little longer.');
  const formData = new FormData();
  images.forEach((image) => formData.append('files', image));
  try {
    const response = await fetch(`${API_BASE_URL}/api/inspect`, { method: 'POST', body: formData });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || 'The photo review couldn’t be completed. Please try again.');
    progress.complete('Your photo review is ready.');
    await new Promise((resolve) => setTimeout(resolve, 300));
    clearPreviewUrls();
    setDialogHeading('PHOTO REVIEW', 'Your inspection');
    resultsBody.replaceChildren(...data.results.map((result, index) => createResultCard(result, { image: images[index] })));
    showToast('Photo review complete. Take a closer look at the results.');
  } catch (error) {
    progress.stop();
    showError(error, 'PHOTO REVIEW', 'Review could not finish');
  }
}

async function analyzeVideo(file, previewUrl) {
  const progress = beginProgress('VIDEO REVIEW', 'Analyzing your video', 45000, 'Preparing a few moments from the clip…', 'The video is still being reviewed. Longer clips can take a little more time.');
  try {
    const frames = await captureVideoFrames(previewUrl);
    progress.setCaption(`Reviewing ${frames.length} moments for visible hazards and defects…`);
    const formData = new FormData();
    formData.append('filename', file.name);
    formData.append('timestamps', JSON.stringify(frames.map((frame) => frame.seconds)));
    frames.forEach((frame, index) => formData.append('frames', frame.blob, `frame-${String(index + 1).padStart(2, '0')}.jpg`));
    const response = await fetch(`${API_BASE_URL}/api/inspect-video`, { method: 'POST', body: formData });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || 'The video review couldn’t be completed. Please try again.');
    progress.complete('Your video review is ready.');
    await new Promise((resolve) => setTimeout(resolve, 300));
    showVideoFindings(data.results, previewUrl);
    showToast('Video review complete. Check the findings against the clip.');
  } catch (error) {
    progress.stop();
    showError(error, 'VIDEO REVIEW', 'Review could not finish');
  }
}

async function handleFiles(files) {
  const selected = [...files];
  if (!selected.length) return;
  const videos = selected.filter((file) => file.type.startsWith('video/'));
  if (videos.length) {
    if (selected.length !== 1) return showToast('Choose one video at a time, or select photos separately.');
    if (videos[0].size > MAX_VIDEO_BYTES) return showToast('That video is over 100 MB. Choose a smaller clip.');
    return showVideoPreview(videos[0]);
  }
  const images = selected.filter((file) => file.type.startsWith('image/'));
  if (!images.length) return showToast('Choose a JPG, PNG, WEBP photo or an MP4, MOV or WebM video.');
  const oversized = images.filter((file) => file.size > MAX_PHOTO_BYTES);
  if (oversized.length) return showToast(`${oversized.length === 1 ? 'One photo is' : `${oversized.length} photos are`} over the 20 MB limit. Choose ${oversized.length === 1 ? 'a smaller one' : 'smaller ones'}.`);
  await inspectPhotos(images);
}

document.querySelector('#chooseFiles').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', (event) => {
  const files = [...event.target.files];
  fileInput.value = '';
  void handleFiles(files);
});
document.querySelector('#closeResults').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => {
  clearPreviewUrls();
  currentVideoResults = null;
  currentVideoPreviewUrl = null;
});
for (const eventName of ['dragenter', 'dragover']) uploadPanel.addEventListener(eventName, (event) => { event.preventDefault(); uploadPanel.classList.add('dragging'); });
for (const eventName of ['dragleave', 'drop']) uploadPanel.addEventListener(eventName, (event) => { event.preventDefault(); uploadPanel.classList.remove('dragging'); });
uploadPanel.addEventListener('drop', (event) => { void handleFiles(event.dataTransfer.files); });
