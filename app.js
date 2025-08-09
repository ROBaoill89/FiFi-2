// Basic data model stored in localStorage under 'fifi-data'
const defaultData = {
  lastDate: null,
  moodEntries: {},   // date => {mood, emotion}
  remindCounts: {},  // date => count
  journal: {},       // date => text
  photos: {},        // date => dataURL
  meds: [            // up to 4 meds with times
    {name:'Morning pill', time:'08:00', taken:false},
    {name:'Noon pill', time:'12:00', taken:false},
    {name:'Afternoon pill', time:'16:00', taken:false},
    {name:'Night pill', time:'20:00', taken:false}
  ],
  water: {goal:8, sips:0, config:{age:null,height:null,weight:null,gender:null}},
  tracker: {}  // date => {mood:true, remind:X, journal:true, photo:true}
};

function getData(){
  const raw = localStorage.getItem('fifi-data');
  return raw ? JSON.parse(raw) : JSON.parse(JSON.stringify(defaultData));
}
function saveData(data){ localStorage.setItem('fifi-data', JSON.stringify(data)); }

const EMOJIS = [
  {id:'happy', char:'😊', label:'Content / calm'},
  {id:'sad', char:'😔', label:'Sad / low'},
  {id:'anx', char:'😰', label:'Anxious'},
  {id:'angry', char:'😠', label:'Angry / frustrated'},
  {id:'neutral', char:'😐', label:'Okay / neutral'},
  {id:'relieved', char:'😌', label:'Relieved / lighter'}
];

const EMOTION_OPTIONS = [
  'a little better than before',
  'overwhelmed',
  'lonely',
  'hopeful',
  'calm',
  'tense',
  'a bit numb',
  'grateful',
  'confused',
  'tired'
];

// ---- Utilities ----
function todayKey(){ const d=new Date(); return d.toISOString().slice(0,10); }
function el(id){ return document.getElementById(id); }

// --- init UI ---
document.addEventListener('DOMContentLoaded', init);

function init(){
  // load data
  const data = getData();

  // set date header
  el('todayDate').textContent = new Date().toLocaleDateString();

  // render emoji buttons
  const emojiList = el('emojiList');
  EMOJIS.forEach(e=>{
    const btn = document.createElement('button');
    btn.className = 'emoji-btn';
    btn.innerHTML = e.char;
    btn.title = e.label;
    btn.onclick = ()=>selectEmoji(e.id);
    btn.dataset.id = e.id;
    emojiList.appendChild(btn);
  });

  // fill emotion dropdown
  const sel = el('emotionSelect');
  EMOTION_OPTIONS.forEach(opt=>{
    const o = document.createElement('option');
    o.value = opt; o.textContent = opt;
    sel.appendChild(o);
  });

  // wire remind button
  el('remindBtn').addEventListener('click', openRemind);
  el('startRemind').addEventListener('click', startRemindFlow);
  el('stopRemind').addEventListener('click', closeRemind);

  // journal
  el('saveJournal').addEventListener('click', saveJournal);
  el('clearJournal').addEventListener('click', clearJournal);

  // photo
  el('photoInput').addEventListener('change', handlePhoto);

  // meds edit
  el('editMeds').addEventListener('click', editMeds);

  // water edit
  el('editWater').addEventListener('click', editWater);

  // load med list / water / tracker
  renderMedList();
  renderWater();
  renderTracker();

  // service worker registration
  if('serviceWorker' in navigator){
    navigator.serviceWorker.register('/sw.js').catch(e=>console.warn('SW failed', e));
  }

  // ask for notification permission early but politely
  if('Notification' in window){
    if (Notification.permission === 'default') {
      Notification.requestPermission().then(p => console.log('notif', p));
    }
  }

  // restore any photo/journal for today
  const k = todayKey();
  if (data.journal[k]) el('journalInput').value = data.journal[k];
  if (data.photos[k]) showPhotoPreview(data.photos[k]);

  updateTrackerUI();
}

// --- mood selection ---
function selectEmoji(id){
  // toggle
  document.querySelectorAll('.emoji-btn').forEach(b=>b.classList.toggle('active', b.dataset.id===id));
  // store mood with the currently selected emotion text
  const emotion = el('emotionSelect').value;
  const data = getData();
  const k = todayKey();
  data.moodEntries[k] = {mood:id, emotion};
  if(!data.tracker[k]) data.tracker[k] = {};
  data.tracker[k].mood = true;
  saveData(data);
  renderTracker();
  showCongratIfComplete(k);
}

// --- remind / speech flow ---
let synth = window.speechSynthesis;
let recognition = null;
let remindState = {listening:false, stage:0};
function openRemind(){
  el('remindModal').style.display='block';
  el('remindText').textContent = '';
}
function closeRemind(){
  el('remindModal').style.display='none';
  stopRecognition();
}

function speak(text, onend){
  if(!('speechSynthesis' in window)) { alert('Speech not supported in this browser.'); if(onend) onend(); return; }
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 0.95;
  u.pitch = 1;
  u.lang = 'en-GB';
  u.onend = onend;
  synth.speak(u);
}

function startRemindFlow(){
  // the script:
  const phrase = "This moment will pass and what I'm feeling right now won't last.";
  // render sentence on screen (capitalization and show)
  el('remindText').textContent = phrase;
  // stage 1: TTS reads phrase and says "Now you try"
  speak(phrase + " Now you try.", ()=> {
    // start speech recognition to listen for user attempt
    startRecognition(phrase, ()=>{
      // when user said the phrase (or recognition ended)
      // stage 2: do it together twice
      speak("Let's do it together a couple of times.", ()=>{
        // repeat phrase twice with TTS and text shown
        let repeats = 2;
        function repeatOnce(){
          if(repeats<=0){
            // done — show smiley and record success
            el('remindText').textContent = "😊 Well done!";
            markRemindComplete();
            return;
          }
          el('remindText').textContent = phrase;
          speak(phrase, ()=>{ repeats--; repeatOnce(); });
        }
        repeatOnce();
      });
    });
  });
}

function startRecognition(targetPhrase, onDetected){
  // set up webkitSpeechRecognition if available
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if(!SpeechRecognition){
    alert('Speech recognition not supported on this browser. You can still follow the exercise manually.');
    onDetected && onDetected();
    return;
  }
  recognition = new SpeechRecognition();
  recognition.lang = 'en-GB';
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  recognition.onresult = function(event){
    const text = event.results[0][0].transcript;
    console.log('heard:', text);
    // very simple fuzzy match: ignore case, check words from target
    if(text.toLowerCase().includes("this moment will pass") || text.toLowerCase().includes("what i'm feeling")){
      recognition.stop();
      onDetected && onDetected();
    } else {
      // prompt to try again
      speak("I didn't hear the sentence clearly. Try saying: " + targetPhrase, ()=> recognition.start());
    }
  };
  recognition.onerror = function(e){
    console.warn('recog error', e);
    onDetected && onDetected(); // fallback
  };
  recognition.onend = function(){ /* on end handled in result or error */ };
  recognition.start();
  remindState.listening = true;
}

function stopRecognition(){
  if(recognition){ recognition.stop(); recognition=null; remindState.listening=false; }
}

// record completion
function markRemindComplete(){
  const data = getData();
  const k = todayKey();
  data.remindCounts[k] = (data.remindCounts[k]||0) + 1;
  if(!data.tracker[k]) data.tracker[k] = {};
  data.tracker[k].remind = data.remindCounts[k];
  saveData(data);
  renderTracker();
  showCongratsAndDog();
}

// --- journal ---
function saveJournal(){
  const content = el('journalInput').value.trim();
  const data = getData();
  const k = todayKey();
  if(!content){ alert('Write at least one short sentence to save.'); return; }
  data.journal[k] = content;
  if(!data.tracker[k]) data.tracker[k] = {};
  data.tracker[k].journal = true;
  saveData(data);
  renderTracker();
  showCongratIfComplete(k);
}

function clearJournal(){
  el('journalInput').value = '';
}

// --- photos ---
function handlePhoto(e){
  const f = e.target.files && e.target.files[0];
  if(!f) return;
  const reader = new FileReader();
  reader.onload = function(evt){
    const dataURL = evt.target.result;
    const data = getData();
    const k = todayKey();
    data.photos[k] = dataURL;
    if(!data.tracker[k]) data.tracker[k] = {};
    data.tracker[k].photo = true;
    saveData(data);
    showPhotoPreview(dataURL);
    renderTracker();
    showCongratIfComplete(k);
  };
  reader.readAsDataURL(f);
}

function showPhotoPreview(dataURL){
  const p = el('photoPreview');
  p.innerHTML = `<img class="photo-preview" src="${dataURL}" alt="photo of the day">`;
}

// --- meds UI ---
function renderMedList(){
  const data = getData();
  const div = el('medList');
  div.innerHTML = '';
  data.meds.forEach((m,i)=>{
    const row = document.createElement('div');
    row.style.display='flex'; row.style.gap='10px'; row.style.alignItems='center'; row.style.marginBottom='8px';
    const checkbox = document.createElement('input');
    checkbox.type='checkbox';
    checkbox.checked = !!m.taken;
    checkbox.addEventListener('change', ()=> {
      const d = getData();
      d.meds[i].taken = checkbox.checked;
      saveData(d);
    });
    const name = document.createElement('div'); name.textContent = `${m.name} (${m.time})`; name.style.flex='1';
    const time = document.createElement('div'); time.className='small'; time.textContent = '';
    row.appendChild(checkbox); row.appendChild(name);
    div.appendChild(row);
  });
}

function editMeds(){
  const data = getData();
  const names = data.meds.map(m=>m.name).join('\n');
  const newNames = prompt('Edit med names (one per line, up to 4):', names);
  if(newNames===null) return;
  const lines = newNames.split('\n').map(s=>s.trim()).filter(Boolean).slice(0,4);
  for(let i=0;i<4;i++){
    data.meds[i] = data.meds[i] || {name:'',time:'08:00',taken:false};
    data.meds[i].name = lines[i] || `Med ${i+1}`;
  }
  saveData(data); renderMedList();
}

// --- water ---
function renderWater(){
  const data = getData();
  const div = el('waterRow');
  div.innerHTML = '';
  const goal = data.water.goal || 8;
  for(let i=1;i<=goal;i++){
    const b = document.createElement('button');
    b.className='track-item';
    b.textContent = i <= data.water.sips ? '💧' : '▫️';
    b.addEventListener('click', ()=> {
      const d = getData();
      if(i <= d.water.sips) d.water.sips = i-1;
      else d.water.sips = i;
      saveData(d); renderWater();
    });
    div.appendChild(b);
  }
}

function editWater(){
  const data = getData();
  const newGoal = prompt('Set daily water goal (number of glasses):', data.water.goal||8);
  if(newGoal===null) return;
  const g = parseInt(newGoal);
  if(isNaN(g) || g<1 || g>20) return alert('Enter a valid number 1-20');
  data.water.goal = g; if(data.water.sips>g) data.water.sips=g;
  saveData(data); renderWater();
}

// --- tracker UI ---
function renderTracker(){
  const data = getData();
  const row = el('trackerRow');
  row.innerHTML = '';
  const k = todayKey();
  const t = data.tracker[k] || {};
  // mood
  if(t.mood) row.appendChild(makeTrackItem('Mood set'));
  if(t.remind) row.appendChild(makeTrackItem(`Remind ×${t.remind}`));
  if(t.journal) row.appendChild(makeTrackItem('Journal written'));
  if(t.photo) row.appendChild(makeTrackItem('Photo added'));
  if(data.water && data.water.sips>0) row.appendChild(makeTrackItem(`Water ${data.water.sips}/${data.water.goal}`));
  // meds summary
  const medsTaken = (data.meds||[]).filter(m=>m.taken).length;
  if(medsTaken) row.appendChild(makeTrackItem(`Meds ${medsTaken}/${(data.meds||[]).length}`));
}

function makeTrackItem(text){
  const d = document.createElement('div');
  d.className = 'track-item';
  d.textContent = text;
  return d;
}

function updateTrackerUI(){
  renderTracker();
}

function showCongratIfComplete(k){
  // if mood + journal + photo + at least one remind (or you can set rules) then show congrats
  const d = getData();
  const t = d.tracker[k] || {};
  const required = ['mood','journal','photo','remind'];
  const doneAll = required.every(r => !!t[r]);
  if(doneAll){
    showCongratsAndDog();
  }
}

function showCongratsAndDog(){
  const elc = el('congrats');
  // simple encouraging message
  elc.innerHTML = `<div style="padding:12px;border-radius:12px;background:linear-gradient(90deg,var(--purple-3),#fff);">🎉 Well done — you've completed your check-ins today! <div style="margin-top:8px" class="small">Here's a little dog clip to celebrate:</div><div style="margin-top:8px"><video width="240" controls src="${getRandomDogClip()}"></video></div></div>`;
}

function getRandomDogClip(){
  // placeholder clips — replace with your own hosted clips or connect to a video API.
  const clips = [
    'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4', // placeholder (not a dog) — replace with actual dog clips hosted by you.
    'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm'
  ];
  // choose different clip each time based on date
  const i = Math.floor(Math.random() * clips.length);
  return clips[i];
}
