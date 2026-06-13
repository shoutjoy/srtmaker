(() => {
  const $ = (id) => document.getElementById(id);
  const audio = $('audio');
  const canvas = $('waveCanvas');
  const ctx = canvas.getContext('2d');

  const state = {
    lines: [],
    selectedIndex: 0,
    playingIndex: -1,
    audioUrl: null,
    audioBuffer: null,
    peaks: [],
    markers: [],
    history: [],
    srtText: '',
    lrcText: '',
    audioFileName: '',
    lyricsFileName: ''
  };

  const guard = (fn) => (...args) => {
    try { return fn(...args); } catch (err) { console.error(err); alert(err.message || String(err)); }
  };

  function parseLyrics(raw) {
    return raw.replace(/\r/g, '').split('\n')
      .map(line => line.replace(/^\[[0-9:.]+\]\s*/, '').trim())
      .filter(Boolean)
      .map((text, index) => ({ index, text, time: null }));
  }

  function secToClock(sec, withHour = false) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const ms = Math.floor((sec % 1) * 1000);
    const total = Math.floor(sec);
    const s = total % 60;
    const m = Math.floor(total / 60) % 60;
    const h = Math.floor(total / 3600);
    const base = `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}.${String(ms).padStart(3,'0')}`;
    return withHour ? `${String(h).padStart(2,'0')}:${base}` : base;
  }
  function secToSrt(sec) { return secToClock(sec, true).replace('.', ','); }
  function secToLrc(sec) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const total = Math.floor(sec), m = Math.floor(total / 60), s = total % 60;
    const cs = Math.floor((sec % 1) * 100);
    return `[${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}.${String(cs).padStart(2,'0')}]`;
  }
  function parseTime(value) {
    const v = String(value || '').trim();
    if (!v) return null;
    if (/^\d+(\.\d+)?$/.test(v)) return Number(v);
    const parts = v.split(':').map(x => x.trim());
    if (parts.length === 2) return Number(parts[0]) * 60 + Number(parts[1]);
    if (parts.length === 3) return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
    return null;
  }

  function setStatus(msg) { $('analysisStatus').textContent = msg; }
  function updateSummary() {
    $('audioName').textContent = state.audioFileName || '없음';
    $('lyricsName').textContent = state.lyricsFileName || '없음';
    $('summaryLineCount').textContent = state.lines.length;
    $('lineCount').textContent = state.lines.length;
  }

  function getEndTime(index) {
    const minDur = Number($('minDur').value) || 1.2;
    const lastDur = Number($('lastDur').value) || 3.0;
    const cur = state.lines[index];
    if (!cur || cur.time == null) return null;
    for (let i = index + 1; i < state.lines.length; i++) {
      if (state.lines[i].time != null && state.lines[i].time > cur.time) return Math.max(cur.time + minDur, state.lines[i].time - 0.05);
    }
    return cur.time + lastDur;
  }

  function selectLine(index, opts = {}) {
    if (!state.lines.length) return;
    state.selectedIndex = Math.max(0, Math.min(index, state.lines.length - 1));
    renderLyrics();
    updateSelectedStrip();
    if (opts.seek && state.lines[state.selectedIndex].time != null) audio.currentTime = state.lines[state.selectedIndex].time;
    if (opts.scroll) scrollToSelected();
  }

  function updateSelectedStrip() {
    const line = state.lines[state.selectedIndex];
    $('selectedInfo').textContent = line ? `#${state.selectedIndex + 1} ${line.time == null ? '--:--.---' : secToClock(line.time)}  ${line.text}` : '선택된 줄 없음';
  }

  function renderLyrics() {
    updateSummary();
    const list = $('lyricsList');
    list.innerHTML = '';
    state.lines.forEach((line, i) => {
      const row = document.createElement('div');
      row.className = 'lyric-row';
      row.dataset.index = i;
      if (i === state.selectedIndex) row.classList.add('active');
      if (i === state.playingIndex) row.classList.add('playing');

      const idx = document.createElement('div'); idx.className = 'idx'; idx.textContent = `#${i + 1}`;
      const play = document.createElement('button'); play.className = 'row-play'; play.textContent = '▶'; play.title = '이 줄부터 재생';
      play.addEventListener('click', (e) => { e.stopPropagation(); selectLine(i); if (line.time != null) { audio.currentTime = line.time; audio.play(); }});

      const time = document.createElement('input'); time.className = 'time-input'; time.value = line.time == null ? '' : secToClock(line.time); time.placeholder = 'mm:ss.000';
      time.addEventListener('change', () => {
        const parsed = parseTime(time.value);
        pushHistory('time-edit', i, line.time);
        line.time = Number.isFinite(parsed) ? Math.max(0, parsed) : null;
        renderLyrics(); drawWaveform(); generate(false);
      });

      const end = document.createElement('div'); end.className = 'end-time'; const endVal = getEndTime(i); end.textContent = endVal == null ? '--:--.---' : secToClock(endVal);
      const lyric = document.createElement('input'); lyric.className = 'lyric-input'; lyric.value = line.text;
      lyric.addEventListener('input', () => { line.text = lyric.value; updateNowLyric(); });

      const actions = document.createElement('div'); actions.className = 'row-actions';
      const sel = document.createElement('button'); sel.textContent = '선택'; sel.addEventListener('click', (e) => { e.stopPropagation(); selectLine(i, { seek: true }); });
      const rec = document.createElement('button'); rec.textContent = '재기록'; rec.addEventListener('click', (e) => { e.stopPropagation(); selectLine(i); recordSelected(false); });
      const minus = document.createElement('button'); minus.className = 'mini'; minus.textContent = '-0.1'; minus.addEventListener('click', (e) => { e.stopPropagation(); adjustTime(i, -0.1); });
      const plus = document.createElement('button'); plus.className = 'mini'; plus.textContent = '+0.1'; plus.addEventListener('click', (e) => { e.stopPropagation(); adjustTime(i, 0.1); });
      actions.append(sel, rec, minus, plus);

      row.addEventListener('click', () => selectLine(i));
      row.append(idx, play, time, end, lyric, actions);
      list.appendChild(row);
    });
    updateSelectedStrip();
  }

  function scrollToSelected() {
    const row = document.querySelector(`.lyric-row[data-index="${state.selectedIndex}"]`);
    if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function pushHistory(type, index, oldTime) { state.history.push({ type, index, oldTime }); if (state.history.length > 200) state.history.shift(); }
  function recordSelected(advance = true) {
    if (!state.lines.length) return alert('가사를 먼저 불러오세요.');
    if (!audio.src) return alert('오디오를 먼저 업로드하세요.');
    const i = state.selectedIndex;
    pushHistory('record', i, state.lines[i].time);
    state.lines[i].time = audio.currentTime;
    if (advance) state.selectedIndex = Math.min(i + 1, state.lines.length - 1);
    renderLyrics(); drawWaveform(); generate(false);
    if ($('autoFollow').checked) scrollToSelected();
  }
  function adjustTime(index, delta) {
    const line = state.lines[index]; if (!line) return;
    pushHistory('adjust', index, line.time);
    line.time = Math.max(0, (line.time ?? audio.currentTime) + delta);
    renderLyrics(); drawWaveform(); generate(false);
  }
  function deleteSelectedTime() {
    if (!state.lines.length) return;
    const i = state.selectedIndex;
    pushHistory('delete', i, state.lines[i].time);
    state.lines[i].time = null;
    renderLyrics(); drawWaveform(); generate(false);
  }
  function undo() {
    const item = state.history.pop(); if (!item) return;
    if (state.lines[item.index]) state.lines[item.index].time = item.oldTime;
    state.selectedIndex = item.index;
    renderLyrics(); drawWaveform(); generate(false); scrollToSelected();
  }

  async function decodeAudioFile(file) {
    const arrayBuffer = await file.arrayBuffer();
    const AC = window.AudioContext || window.webkitAudioContext;
    const ac = new AC();
    const buffer = await ac.decodeAudioData(arrayBuffer.slice(0));
    await ac.close();
    return buffer;
  }
  function buildPeaks(buffer, width = 1200) {
    const ch = buffer.getChannelData(0);
    const step = Math.max(1, Math.floor(ch.length / width));
    const peaks = [];
    for (let i = 0; i < width; i++) {
      let min = 1, max = -1, sum = 0;
      const start = i * step, end = Math.min(ch.length, start + step);
      for (let j = start; j < end; j++) { const v = ch[j]; if (v < min) min = v; if (v > max) max = v; sum += v*v; }
      peaks.push({ min, max, rms: Math.sqrt(sum / Math.max(1, end-start)) });
    }
    return peaks;
  }
  function drawWaveform() {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(500, Math.floor(rect.width * dpr));
    canvas.height = Math.max(150, Math.floor(rect.height * dpr));
    ctx.setTransform(dpr,0,0,dpr,0,0);
    const w = rect.width, h = rect.height;
    ctx.clearRect(0,0,w,h);
    ctx.fillStyle = '#030817'; ctx.fillRect(0,0,w,h);
    ctx.strokeStyle = 'rgba(255,255,255,.09)'; ctx.beginPath(); ctx.moveTo(0,h/2); ctx.lineTo(w,h/2); ctx.stroke();
    if (!state.peaks.length) {
      ctx.fillStyle = '#7f8da8'; ctx.textAlign='center'; ctx.fillText('오디오를 업로드하면 파형이 표시됩니다.', w/2, h/2); return;
    }
    const step = Math.max(1, Math.floor(state.peaks.length / w));
    ctx.strokeStyle = '#1aa7e1'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x < w; x++) {
      const p = state.peaks[Math.min(state.peaks.length-1, Math.floor(x * step))];
      const y1 = h/2 + p.min * h * .46, y2 = h/2 + p.max * h * .46;
      ctx.moveTo(x, y1); ctx.lineTo(x, y2);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(56,189,248,.18)';
    for (let x = 0; x < w; x++) {
      const p = state.peaks[Math.min(state.peaks.length-1, Math.floor(x * step))];
      const bar = p.rms * h * 1.7; ctx.fillRect(x, h/2 - bar/2, 1, bar);
    }
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      state.lines.forEach((line, i) => {
        if (line.time == null) return;
        const x = line.time / audio.duration * w;
        ctx.strokeStyle = i === state.selectedIndex ? '#f97316' : 'rgba(34,197,94,.75)';
        ctx.lineWidth = i === state.selectedIndex ? 2 : 1;
        ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,h); ctx.stroke();
      });
    }
  }

  function updatePlayhead() {
    const dur = audio.duration || 0;
    const pct = dur ? Math.min(100, Math.max(0, audio.currentTime / dur * 100)) : 0;
    $('playhead').style.left = `${pct}%`;
    const clock = secToClock(audio.currentTime || 0);
    $('clock').textContent = clock; $('timelineClock').textContent = clock;
    updatePlayingIndex(); updateNowLyric();
    requestAnimationFrame(updatePlayhead);
  }
  function updatePlayingIndex() {
    const t = audio.currentTime;
    let idx = -1;
    for (let i = 0; i < state.lines.length; i++) {
      const cur = state.lines[i]; if (cur.time == null || t < cur.time) continue;
      const end = getEndTime(i);
      if (end == null || t <= end) idx = i;
    }
    if (idx !== state.playingIndex) {
      state.playingIndex = idx;
      if ($('autoFollow').checked && idx >= 0) { state.selectedIndex = idx; renderLyrics(); scrollToSelected(); }
      else renderLyrics();
    }
  }
  function updateNowLyric() {
    const idx = state.playingIndex >= 0 ? state.playingIndex : state.selectedIndex;
    const line = state.lines[idx];
    if (!line) { $('nowLyric').textContent = '가사 시간이 설정되면 여기에 표시됩니다.'; $('nextLyric').textContent = '다음: -'; $('currentRange').textContent = '--:--.--- ~ --:--.---'; return; }
    $('nowLyric').textContent = line.text;
    const end = getEndTime(idx);
    $('currentRange').textContent = `${line.time == null ? '--:--.---' : secToClock(line.time)} ~ ${end == null ? '--:--.---' : secToClock(end)}`;
    const next = state.lines[idx + 1]; $('nextLyric').textContent = next ? `다음: ${next.text}` : '다음: -';
  }

  async function autoSilence() {
    if (!state.lines.length) return alert('가사를 먼저 불러오세요.');
    if (!state.audioBuffer) return alert('오디오를 먼저 업로드하세요.');
    const threshold = Number($('silenceThreshold').value) || 0.025;
    const minSilence = Number($('minSilence').value) || 0.35;
    const frameSec = Number($('analysisFrame').value) || 0.05;
    const buffer = state.audioBuffer, sr = buffer.sampleRate, ch = buffer.getChannelData(0);
    const frame = Math.max(256, Math.floor(sr * frameSec));
    const rmsFrames = [];
    for (let i = 0; i < ch.length; i += frame) {
      let sum = 0, n = Math.min(frame, ch.length - i);
      for (let j = 0; j < n; j++) sum += ch[i+j] * ch[i+j];
      rmsFrames.push({ time: i / sr, rms: Math.sqrt(sum / n) });
    }
    const starts = [0];
    let silentStart = null;
    const minFrames = Math.max(1, Math.round(minSilence / frameSec));
    for (let i = 0; i < rmsFrames.length; i++) {
      const silent = rmsFrames[i].rms < threshold;
      if (silent && silentStart == null) silentStart = i;
      if (!silent && silentStart != null) {
        if (i - silentStart >= minFrames) starts.push(rmsFrames[i].time);
        silentStart = null;
      }
    }
    const candidates = uniqueSorted(starts).filter(t => t < buffer.duration - 0.2);
    let times = [];
    if (candidates.length >= state.lines.length) {
      const step = (candidates.length - 1) / Math.max(1, state.lines.length - 1);
      times = state.lines.map((_, i) => candidates[Math.round(i * step)]);
    } else {
      times = state.lines.map((_, i) => i * buffer.duration / state.lines.length);
      candidates.forEach((t, i) => { if (i < times.length) times[i] = t; });
    }
    state.lines.forEach((line, i) => { pushHistory('auto', i, line.time); line.time = times[i]; });
    state.selectedIndex = 0;
    renderLyrics(); drawWaveform(); generate(false);
    setStatus(`자동 배치 완료: 후보 ${candidates.length}개, 가사 ${state.lines.length}줄에 배치했습니다.`);
    $('setupPanel').classList.add('collapsed'); $('toggleSetup').textContent = '파일 및 설정 펼치기';
  }
  function uniqueSorted(arr) {
    const out = [];
    arr.sort((a,b)=>a-b).forEach(t => { if (!out.length || Math.abs(t - out[out.length-1]) > 0.25) out.push(t); });
    return out;
  }
  function autoEven() {
    if (!state.lines.length) return alert('가사를 먼저 불러오세요.');
    const dur = audio.duration || state.audioBuffer?.duration;
    if (!Number.isFinite(dur)) return alert('오디오 길이를 확인할 수 없습니다.');
    state.lines.forEach((line, i) => { pushHistory('even', i, line.time); line.time = i * dur / state.lines.length; });
    renderLyrics(); drawWaveform(); generate(false); setStatus('균등 배치를 완료했습니다.');
  }
  function sortTimes() {
    let last = -0.001;
    state.lines.forEach((line, i) => {
      if (line.time == null) return;
      pushHistory('sort', i, line.time);
      if (line.time <= last) line.time = last + 0.2;
      last = line.time;
    });
    renderLyrics(); drawWaveform(); generate(false);
  }

  function normalizedLines() {
    const minDur = Number($('minDur').value) || 1.2;
    const lastDur = Number($('lastDur').value) || 3;
    let last = 0;
    const lines = state.lines.map((x,i) => {
      let time = x.time;
      if (time == null || !Number.isFinite(time)) time = i === 0 ? 0 : last + minDur;
      if (time <= last && i > 0) time = last + minDur;
      last = time;
      return { ...x, time };
    });
    return lines.map((line, i) => {
      const next = lines[i+1];
      const end = next ? Math.max(line.time + minDur, next.time - 0.05) : line.time + lastDur;
      return { ...line, end };
    });
  }
  function generate(show = true) {
    if (!state.lines.length) return;
    const lines = normalizedLines();
    state.srtText = lines.map((line, i) => `${i+1}\n${secToSrt(line.time)} --> ${secToSrt(line.end)}\n${line.text}`).join('\n\n');
    state.lrcText = lines.map(line => `${secToLrc(line.time)}${line.text}`).join('\n');
    if (show) $('output').value = `===== SRT =====\n${state.srtText}\n\n===== LRC =====\n${state.lrcText}`;
  }
  function download(name, content) {
    if (!content) generate(false);
    const blob = new Blob([content || ''], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
  }

  $('audioFile').addEventListener('change', guard(async (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    if (state.audioUrl) URL.revokeObjectURL(state.audioUrl);
    state.audioFileName = file.name; $('audioName').textContent = file.name;
    state.audioUrl = URL.createObjectURL(file); audio.src = state.audioUrl;
    setStatus('오디오 분석 중...');
    state.audioBuffer = await decodeAudioFile(file);
    state.peaks = buildPeaks(state.audioBuffer, 1800);
    $('durationLabel').textContent = secToClock(state.audioBuffer.duration).replace(/^00:/,'');
    drawWaveform(); updateSummary(); setStatus('오디오 파형 분석 완료. 자동 배치 또는 수동 기록을 진행하세요.');
  }));
  $('lyricsFile').addEventListener('change', guard(async (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    state.lyricsFileName = file.name; $('lyricsName').textContent = file.name;
    $('lyricsInput').value = await file.text(); updateSummary();
  }));
  $('parseLyrics').addEventListener('click', () => {
    state.lines = parseLyrics($('lyricsInput').value); state.selectedIndex = 0; state.playingIndex = -1; state.history = [];
    renderLyrics(); drawWaveform(); updateNowLyric(); setStatus(`가사 ${state.lines.length}줄을 불러왔습니다.`);
  });
  $('collapseAfterLoad').addEventListener('click', () => { $('parseLyrics').click(); $('setupPanel').classList.add('collapsed'); $('toggleSetup').textContent='파일 및 설정 펼치기'; });
  $('toggleSetup').addEventListener('click', () => { const p=$('setupPanel'); p.classList.toggle('collapsed'); $('toggleSetup').textContent = p.classList.contains('collapsed') ? '파일 및 설정 펼치기' : '파일 및 설정 접기'; });
  $('clearAll').addEventListener('click', () => { if (!confirm('모든 파일과 시간을 초기화할까요?')) return; location.reload(); });

  async function togglePlay() { if (!audio.src) return alert('오디오를 먼저 업로드하세요.'); if (audio.paused) await audio.play(); else audio.pause(); }
  audio.addEventListener('play', () => { $('playPause').textContent='Pause'; $('tlPlay').textContent='Pause'; });
  audio.addEventListener('pause', () => { $('playPause').textContent='Play'; $('tlPlay').textContent='Play'; });
  audio.addEventListener('loadedmetadata', () => { $('durationLabel').textContent = secToClock(audio.duration).replace(/^00:/,''); drawWaveform(); });
  $('playPause').addEventListener('click', togglePlay); $('tlPlay').addEventListener('click', togglePlay);
  $('toStart').addEventListener('click', () => audio.currentTime = 0);
  $('toEnd').addEventListener('click', () => { if (Number.isFinite(audio.duration)) audio.currentTime = Math.max(0, audio.duration - .1); });
  ['back5','tlBack5'].forEach(id => $(id).addEventListener('click', () => audio.currentTime = Math.max(0, audio.currentTime - 5)));
  ['forward5','tlForward5'].forEach(id => $(id).addEventListener('click', () => audio.currentTime = Math.min(audio.duration || audio.currentTime + 5, audio.currentTime + 5)));
  $('tapSync').addEventListener('click', () => recordSelected(true));
  $('rewriteCurrent').addEventListener('click', () => recordSelected(false));
  $('deleteSelectedTime').addEventListener('click', deleteSelectedTime);
  $('undoTap').addEventListener('click', undo);
  $('prevLine').addEventListener('click', () => selectLine(state.selectedIndex - 1, { seek: true, scroll: true }));
  $('nextLine').addEventListener('click', () => selectLine(state.selectedIndex + 1, { seek: true, scroll: true }));
  $('showSelected').addEventListener('click', scrollToSelected);
  $('autoSilence').addEventListener('click', guard(autoSilence));
  $('autoEven').addEventListener('click', autoEven);
  $('sortTimes').addEventListener('click', sortTimes);
  $('clearTimes').addEventListener('click', () => { state.lines.forEach((l,i)=>{pushHistory('clear',i,l.time); l.time=null;}); renderLyrics(); drawWaveform(); generate(false); });
  $('generate').addEventListener('click', () => generate(true));
  $('downloadSrt').addEventListener('click', () => { generate(false); download('subtitles.srt', state.srtText); });
  $('downloadLrc').addEventListener('click', () => { generate(false); download('lyrics.lrc', state.lrcText); });
  $('downloadTxt').addEventListener('click', () => download('lyrics-time-table.txt', state.lines.map((l,i)=>`${i+1}\t${l.time==null?'':secToClock(l.time)}\t${l.text}`).join('\n')));

  canvas.addEventListener('click', (e) => {
    if (!Number.isFinite(audio.duration)) return;
    const r = canvas.getBoundingClientRect(); audio.currentTime = (e.clientX - r.left) / r.width * audio.duration;
  });
  window.addEventListener('resize', drawWaveform);
  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.code === 'Space') { e.preventDefault(); recordSelected(true); }
    if (e.code === 'Enter') { e.preventDefault(); recordSelected(false); }
    if (e.code === 'Delete' || e.code === 'Backspace') { e.preventDefault(); deleteSelectedTime(); }
    if (e.code === 'ArrowUp') { e.preventDefault(); selectLine(state.selectedIndex - 1, { scroll: true }); }
    if (e.code === 'ArrowDown') { e.preventDefault(); selectLine(state.selectedIndex + 1, { scroll: true }); }
    if (e.code === 'ArrowLeft') { e.preventDefault(); if (state.lines[state.selectedIndex]) adjustTime(state.selectedIndex, -0.1); }
    if (e.code === 'ArrowRight') { e.preventDefault(); if (state.lines[state.selectedIndex]) adjustTime(state.selectedIndex, 0.1); }
  });

  renderLyrics(); drawWaveform(); updatePlayhead();
})();
