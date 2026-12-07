(() => {
  const configured = String(window.SBORNIK_API_URL || '').trim().replace(/\/$/, '');
  const apiBase = configured && !configured.includes('REPLACE-WITH-YOUR') ? configured : '';
  const $ = (selector, root = document) => root.querySelector(selector);
  const state = { user: null, token: localStorage.getItem('sbornik.token') || '', articles: [], sort: 'new', query: '', category: '', tag: '', view: 'all', activeArticle: null, theme: document.body.dataset.theme === 'dark' ? 'dark' : 'light' };
  const modal = $('#modal'), backdrop = $('#modal-backdrop'), toast = $('#toast');
  let activeDraftSaver=null;
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const initials = user => `${user?.firstName?.[0] || user?.login?.[0] || '?'}${user?.lastName?.[0] || ''}`.toUpperCase();
  const avatar = (user, size = '') => `<span class="avatar ${size}">${user?.avatar ? `<img src="${escapeHtml(user.avatar)}" alt="">` : escapeHtml(initials(user))}</span>`;
  const fullName = user => `${user?.firstName || ''} ${user?.lastName || ''}`.trim() || user?.login || 'Читатель';
  const timeLabel = value => { const date = new Date(String(value).replace(' ', 'T') + (String(value).includes('Z') ? '' : 'Z')); if (Number.isNaN(+date)) return ''; return new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short'}).format(date); };
  const plainText = html => { const node=document.createElement('div'); node.innerHTML=html || ''; return (node.textContent || '').replace(/\s+/g,' ').trim(); };
  let toastTimer;
  function notify(message) { toast.textContent = message; toast.classList.add('visible'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>toast.classList.remove('visible'),3000); }
  async function api(path, options = {}) {
    if (!apiBase) throw new Error('Сейчас не получается связаться с сайтом. Попробуйте позже.');
    const response = await fetch(`${apiBase}/api${path}`, { ...options, headers:{ ...(state.token ? { Authorization:`Bearer ${state.token}` } : {}), ...(options.body ? {'Content-Type':'application/json'} : {}), ...(options.headers || {}) } });
    let data = {}; try { data=await response.json(); } catch {}
    if (!response.ok) throw new Error(data.error || `Ошибка запроса (${response.status})`);
    return data;
  }
  function showModal(content, wide = false) { if(!backdrop.classList.contains('hidden')&&activeDraftSaver){activeDraftSaver();activeDraftSaver=null;}modal.className=`modal${wide?' wide':''}`; modal.innerHTML=content; backdrop.classList.remove('hidden'); document.body.style.overflow='hidden'; }
  function closeModal() { if(activeDraftSaver){activeDraftSaver();activeDraftSaver=null;}backdrop.classList.add('hidden'); document.body.style.overflow=''; state.activeArticle=null; }
  backdrop.addEventListener('click', event => { if(event.target===backdrop) closeModal(); });
  document.addEventListener('keydown', event => { if(event.key==='Escape'&&!backdrop.classList.contains('hidden')) closeModal(); if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){event.preventDefault();openSearchDialog();} });
  function closeButton(){return '<button class="modal-close" type="button" aria-label="Закрыть">×</button>';}
  function bindClose(){const button=$('.modal-close'); if(button)button.onclick=closeModal;}

  const sunIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg>';
  const moonIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.2 15.3A8.7 8.7 0 0 1 8.7 3.8 8.8 8.8 0 1 0 20.2 15.3Z"/></svg>';
  const searchIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></svg>';
  function updateThemeButton() {
    const button=$('#theme-toggle');
    if(button){const dark=state.theme==='dark';button.innerHTML=dark?moonIcon:sunIcon;button.setAttribute('aria-label',dark?'Включить светлую тему':'Включить тёмную тему');button.title=dark?'Светлая тема':'Тёмная тема';button.setAttribute('aria-pressed',String(dark));}
    const meta=$('meta[name="theme-color"]');if(meta)meta.content=state.theme==='dark'?'#191a16':'#ffffff';
  }
  function setTheme(theme) {
    state.theme=theme==='dark'?'dark':'light';
    document.body.dataset.theme=state.theme;
    try{localStorage.setItem('sbornik.theme',state.theme);}catch{}
    updateThemeButton();
  }
  function renderHeader() {
    const host=$('#header-actions');
    const account=state.user ? `<button class="profile-button" id="profile-button">${avatar(state.user,'sm')}<span>${escapeHtml(state.user.firstName)}</span><span>⌄</span></button>` : '<button class="login-button" id="login-button">Войти</button><button class="signup-button" id="signup-button">Создать аккаунт</button>';
    host.innerHTML=`<button class="icon-button" id="search-open" aria-label="Поиск статей" title="Поиск статей">${searchIcon}</button><button class="icon-button theme-toggle" id="theme-toggle" aria-pressed="false"></button>${account}`;
    $('#search-open').addEventListener('click',openSearchDialog);
    $('#theme-toggle').addEventListener('click',()=>setTheme(state.theme==='dark'?'light':'dark'));
    $('#login-button')?.addEventListener('click',()=>authDialog('login'));
    $('#signup-button')?.addEventListener('click',()=>authDialog('register'));
    $('#profile-button')?.addEventListener('click',profileDialog);
    updateThemeButton();updateViewTabs();
  }
  function authDialog(mode) {
    const register=mode==='register';
    showModal(`${closeButton()}<div class="eyebrow">СООБЩЕСТВО АВТОРОВ</div><h2>${register?'Создать аккаунт':'С возвращением'}</h2><p class="modal-sub">${register?'Присоединяйтесь и делитесь тем, что знаете.':'Войдите, чтобы публиковать статьи и обсуждать их.'}</p><form id="auth-form">${register?'<div class="form-row"><div class="form-field"><label for="first-name">Имя</label><input id="first-name" name="firstName" autocomplete="given-name" required maxlength="50"></div><div class="form-field"><label for="last-name">Фамилия</label><input id="last-name" name="lastName" autocomplete="family-name" required maxlength="50"></div></div>':''}<div class="form-field"><label for="auth-login">Логин</label><input id="auth-login" name="login" autocomplete="username" minlength="3" maxlength="24" required></div><div class="form-field"><label for="auth-password">Пароль</label><input id="auth-password" name="password" type="password" autocomplete="${register?'new-password':'current-password'}" minlength="8" maxlength="128" required>${register?'<small style="color:#999;font-size:10px">Не менее 8 символов</small>':''}</div><div class="form-error" id="form-error"></div><button class="button primary modal-submit" type="submit">${register?'Зарегистрироваться':'Войти'}</button></form><p class="switch-auth">${register?'Уже есть аккаунт?':'Впервые здесь?'} <button type="button" id="switch-auth">${register?'Войти':'Создать аккаунт'}</button></p>`);
    bindClose(); $('#switch-auth').onclick=()=>authDialog(register?'login':'register');
    $('#auth-form').onsubmit=async event=>{event.preventDefault();const form=new FormData(event.currentTarget);const button=$('.modal-submit');button.disabled=true;button.textContent='Подождите…';$('#form-error').textContent='';try{const result=await api(register?'/auth/register':'/auth/login',{method:'POST',body:JSON.stringify(Object.fromEntries(form))});state.user=result.user;state.token=result.token;localStorage.setItem('sbornik.token',state.token);renderHeader();closeModal();notify(register?'Аккаунт создан. Добро пожаловать!':'Вы вошли в аккаунт.');}catch(error){$('#form-error').textContent=error.message;button.disabled=false;button.textContent=register?'Зарегистрироваться':'Войти';}};
  }
  function profileDialog(){
    showModal(`${closeButton()}<div class="eyebrow">ВАШ ПРОФИЛЬ</div><h2>${escapeHtml(fullName(state.user))}</h2><p class="modal-sub">@${escapeHtml(state.user.login)}</p><div class="profile-avatar-wrap">${avatar(state.user,'lg')}<label for="avatar-file">Изменить фото<input type="file" id="avatar-file" accept="image/png,image/jpeg,image/webp,image/gif"></label></div><div class="form-field"><label for="profile-bio">О себе</label><textarea id="profile-bio" maxlength="280" rows="3" placeholder="Пара слов о себе">${escapeHtml(state.user.bio||'')}</textarea></div><div class="form-error" id="profile-error"></div><button class="button primary" id="save-profile" style="width:100%;margin-top:8px">Сохранить профиль</button><button class="button outline" id="logout-button" style="width:100%;margin-top:8px">Выйти из аккаунта</button>`);
    bindClose();$('#save-profile').onclick=async()=>{try{const result=await api('/profile',{method:'PUT',body:JSON.stringify({bio:$('#profile-bio').value})});state.user=result.user;notify('Профиль обновлён.');profileDialog();}catch(error){$('#profile-error').textContent=error.message;}};$('#logout-button').onclick=async()=>{try{await api('/auth/logout',{method:'POST'});}catch{}state.user=null;state.token='';state.view='all';localStorage.removeItem('sbornik.token');renderHeader();$('#all-articles-tab').click();closeModal();notify('Вы вышли из аккаунта.');};
    $('#avatar-file').onchange=async event=>{const file=event.target.files[0];if(!file)return;if(file.size>3*1024*1024){$('#profile-error').textContent='Файл должен быть меньше 3 МБ.';return;}const data=await fileData(file);try{const result=await api('/profile/avatar',{method:'POST',body:JSON.stringify({data})});state.user.avatar=result.avatar;renderHeader();profileDialog();notify('Аватар обновлён.');}catch(error){$('#profile-error').textContent=error.message;}};
  }
  async function openAuthor(login){
    try{
      const data=await api(`/users/${encodeURIComponent(login)}`),user=data.user;
      showModal(`${closeButton()}<div class="author-page-head">${avatar(user,'lg')}<div><div class="eyebrow">АВТОР</div><h2>${escapeHtml(fullName(user))}</h2><p class="modal-sub">@${escapeHtml(user.login)}</p></div></div><p class="author-bio">${escapeHtml(user.bio||'')}</p><h3 class="comments-title">Статьи автора · ${data.articles.length}</h3><div class="author-article-list" id="author-article-list"></div>`,true);bindClose();
      const list=$('#author-article-list');
      if(!data.articles.length){list.innerHTML='<p class="modal-sub">Пока нет опубликованных статей.</p>';return;}
      for(const article of data.articles){const item=document.createElement('button');item.type='button';item.className='author-article-item';item.innerHTML=`<span><strong>${escapeHtml(article.title)}</strong><small>${escapeHtml(article.category)} · ${escapeHtml(timeLabel(article.createdAt))} · ♥ ${article.likeCount}</small></span><span>↗</span>`;item.onclick=()=>openArticle(article.id,article);list.appendChild(item);}
    }catch(error){notify(error.message);}
  }
  const fileData=file=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});

  async function loadArticles(){
    const grid=$('#article-grid'); if(!apiBase){grid.innerHTML='<div class="loading-card">Лента пока недоступна. Попробуйте зайти чуть позже.</div>';return;}
    grid.innerHTML='<div class="loading-card"><span class="spinner"></span> Загружаем сборник…</div>';
    try{
      if(state.view==='bookmarks'){
        const result=await api('/bookmarks');state.articles=result.articles;
      }else{
        const params=new URLSearchParams({sort:state.sort});
        if(state.query)params.set('q',state.query);if(state.category)params.set('category',state.category);if(state.tag)params.set('tag',state.tag);
        const result=await api(`/articles?${params.toString()}`);state.articles=result.articles;
      }
      renderTaxonomy();renderArticles();
    }catch{grid.innerHTML=`<div class="loading-card">Не удалось загрузить статьи. Проверьте подключение и попробуйте ещё раз.<br><br><button class="button outline" id="retry-load">Повторить</button></div>`;$('#retry-load').onclick=loadArticles;}
  }
  const CATEGORIES=['Учёба','Техника','Советы','Жизнь','Другое'];
  function updateViewTabs(){
    const saved=$('#bookmarks-tab'), all=$('#all-articles-tab');if(!saved||!all)return;
    saved.classList.toggle('hidden',!state.user);saved.classList.toggle('selected',state.view==='bookmarks');all.classList.toggle('selected',state.view==='all');
  }
  function renderTaxonomy(){
    const categoryRow=$('#category-row'),tagRow=$('#tag-row');if(!categoryRow||!tagRow)return;
    categoryRow.classList.toggle('hidden',state.view==='bookmarks');tagRow.classList.toggle('hidden',state.view==='bookmarks');
    categoryRow.innerHTML='';
    const all=document.createElement('button');all.type='button';all.className=`category-chip${!state.category?' active':''}`;all.textContent='Все темы';all.onclick=()=>{state.category='';state.tag='';loadArticles();};categoryRow.appendChild(all);
    CATEGORIES.forEach(category=>{const button=document.createElement('button');button.type='button';button.className=`category-chip${state.category===category?' active':''}`;button.textContent=category;button.onclick=()=>{state.category=category;state.tag='';loadArticles();};categoryRow.appendChild(button);});
    const tags=[...new Set(state.articles.flatMap(article=>article.tags||[]))].sort((a,b)=>a.localeCompare(b,'ru')).slice(0,12);
    tagRow.innerHTML=tags.length?'<span class="tag-caption">Теги</span>':'';
    tags.forEach(tag=>{const button=document.createElement('button');button.type='button';button.className=`tag-chip${state.tag===tag?' active':''}`;button.textContent=`#${tag}`;button.onclick=()=>{state.tag=state.tag===tag?'':tag;loadArticles();};tagRow.appendChild(button);});
    updateViewTabs();
  }
  $('#all-articles-tab').onclick=()=>{state.view='all';$('#collection-title').innerHTML='Свежие статьи<span class="period">.</span>';$('#collection-subtitle').textContent='Мысли и открытия, которыми поделились читатели';updateViewTabs();loadArticles();};
  $('#bookmarks-tab').onclick=()=>{if(!state.user){authDialog('login');return;}state.view='bookmarks';state.category='';state.tag='';$('#collection-title').innerHTML='Закладки<span class="period">.</span>';$('#collection-subtitle').textContent='Статьи, которые вы сохранили';updateViewTabs();loadArticles();};
  function renderArticles(){
    const grid=$('#article-grid'),empty=$('#empty-state');let list=[...state.articles];
    if(state.sort==='popular')list.sort((a,b)=>b.likeCount-a.likeCount||b.commentCount-a.commentCount||new Date(b.createdAt)-new Date(a.createdAt));
    grid.innerHTML='';empty.classList.toggle('hidden',list.length>0);
    if(!list.length){
      const saved=state.view==='bookmarks',filtered=Boolean(state.category||state.tag||state.query);
      $('#empty-title').textContent=saved?'Пока нет закладок':filtered?'Ничего не нашлось':'Здесь начинается история';
      $('#empty-description').textContent=saved?'Сохраняйте понравившиеся статьи — они появятся здесь.':filtered?'Попробуйте выбрать другую тему или снять фильтр.':'Пока статей нет. Поделитесь первой идеей со всеми.';
      const button=$('#empty-create');button.textContent=saved?'Ко всем статьям':filtered?'Сбросить фильтры':'Написать статью';button.onclick=saved?()=>$('#all-articles-tab').click():filtered?()=>{state.category='';state.tag='';state.query='';loadArticles();}:()=>createDialog();return;
    }
    for(const article of list){
      const excerpt=plainText(article.body),card=document.createElement('article');card.className='article-card';card.tabIndex=0;card.setAttribute('role','button');card.setAttribute('aria-label',`Открыть статью ${article.title}`);
      card.innerHTML=`<div class="article-meta">${avatar(article.author)}<button type="button" class="author-link">${escapeHtml(fullName(article.author))}</button><span>·</span><span>${escapeHtml(timeLabel(article.createdAt))}</span></div><h3>${escapeHtml(article.title)}</h3><div class="article-taxonomy"><span class="category-badge">${escapeHtml(article.category||'Другое')}</span>${(article.tags||[]).slice(0,3).map(tag=>`<span class="tag-label">#${escapeHtml(tag)}</span>`).join('')}</div><p class="article-excerpt">${escapeHtml(excerpt||'Откройте статью, чтобы прочитать её полностью.')}</p><div class="article-footer"><span class="comments">▤ ${article.commentCount} ${pluralComments(article.commentCount)}</span><button type="button" class="card-like" aria-pressed="${article.liked}">♥ ${article.likeCount||0}</button><span class="arrow">↗</span></div>`;
      card.onclick=()=>openArticle(article.id);card.onkeydown=e=>{if(e.target===card&&(e.key==='Enter'||e.key===' ')){e.preventDefault();openArticle(article.id);}};
      $('.author-link',card).onclick=e=>{e.stopPropagation();openAuthor(article.author.login);};$('.card-like',card).onclick=e=>{e.stopPropagation();toggleLike(article.id,e.currentTarget);};grid.appendChild(card);
    }
  }
  function pluralComments(n){const mod10=n%10,mod100=n%100;return mod10===1&&mod100!==11?'комментарий':mod10>=2&&mod10<=4&&(mod100<12||mod100>14)?'комментария':'комментариев';}
  async function toggleLike(id,button){
    if(!state.user){authDialog('login');return;}
    try{const result=await api(`/articles/${id}/like`,{method:'POST'});button.classList.toggle('liked',result.liked);button.setAttribute('aria-pressed',String(result.liked));button.innerHTML=`♥ ${result.likeCount}`;const article=state.articles.find(item=>item.id===id);if(article){article.liked=result.liked;article.likeCount=result.likeCount;}const modalLike=$('#detail-like');if(modalLike&&state.activeArticle?.id===id){modalLike.classList.toggle('liked',result.liked);modalLike.setAttribute('aria-pressed',String(result.liked));modalLike.innerHTML=`♥ ${result.likeCount}`;}}
    catch(error){notify(error.message);}
  }
  async function toggleBookmark(id,button){
    if(!state.user){authDialog('login');return;}
    try{const result=await api(`/articles/${id}/bookmark`,{method:'POST'});button.classList.toggle('saved',result.bookmarked);button.setAttribute('aria-pressed',String(result.bookmarked));button.textContent=result.bookmarked?'В закладках':'В закладки';const article=state.articles.find(item=>item.id===id);if(article)article.bookmarked=result.bookmarked;if(state.view==='bookmarks'&&!result.bookmarked){state.articles=state.articles.filter(item=>item.id!==id);renderTaxonomy();renderArticles();}}
    catch(error){notify(error.message);}
  }
  function openSearchDialog() {
    const authors=[...new Map(state.articles.map(article=>[article.author.login,article.author])).values()].sort((a,b)=>fullName(a).localeCompare(fullName(b),'ru'));
    showModal(`${closeButton()}<div class="eyebrow">ПОИСК ПО СБОРНИКУ</div><h2>Найти статью</h2><p class="modal-sub">Введите тему или выберите автора.</p><div class="search-dialog-fields"><label class="search-modal-input"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></svg><input id="dialog-query" type="search" placeholder="Например, как выбрать ноутбук…" autocomplete="off"></label><label class="author-select-label"><span>Автор</span><select id="dialog-author"><option value="">Все авторы</option>${authors.map(author=>`<option value="${escapeHtml(author.login)}">${escapeHtml(fullName(author))} (@${escapeHtml(author.login)})</option>`).join('')}</select></label></div><div class="search-results" id="search-results" aria-live="polite"><div class="loading-card"><span class="spinner"></span> Ищем статьи…</div></div>`,true);
    bindClose();
    const input=$('#dialog-query'), authorSelect=$('#dialog-author'), results=$('#search-results');
    let timer, requestId=0;
    const update=async()=>{
      const current=++requestId;
      results.innerHTML='<div class="loading-card"><span class="spinner"></span> Ищем статьи…</div>';
      const params=new URLSearchParams({q:input.value.trim()});
      try{
        const data=await api(`/articles?${params.toString()}`);
        if(current!==requestId||!$('#search-results'))return;
        const known=new Set([...authorSelect.options].map(option=>option.value));
        for(const article of data.articles){if(article.author?.login&&!known.has(article.author.login)){const option=document.createElement('option');option.value=article.author.login;option.textContent=`${fullName(article.author)} (@${article.author.login})`;authorSelect.appendChild(option);known.add(article.author.login);}}
        const filtered=data.articles.filter(article=>!authorSelect.value||article.author.login.toLowerCase()===authorSelect.value.toLowerCase());
        if(!filtered.length){results.innerHTML='<div class="search-empty"><span>Ничего не нашлось</span><p>Попробуйте изменить запрос или выбрать другого автора.</p></div>';return;}
        results.innerHTML='';
        for(const article of filtered){
          const item=document.createElement('button');item.type='button';item.className='search-result';
          item.innerHTML=`${avatar(article.author,'sm')}<span class="search-result-copy"><strong>${escapeHtml(article.title)}</strong><small>${escapeHtml(fullName(article.author))} · @${escapeHtml(article.author.login)} · ${escapeHtml(timeLabel(article.createdAt))}</small></span><span class="search-result-arrow">↗</span>`;
          item.addEventListener('click',()=>openArticle(article.id,article));results.appendChild(item);
        }
      }catch{if(current===requestId)results.innerHTML='<div class="search-empty"><span>Не получилось найти статьи</span><p>Проверьте подключение и попробуйте ещё раз.</p></div>'; }
    };
    input.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(update,180);});
    authorSelect.addEventListener('change',update);
    update();
    requestAnimationFrame(()=>input.focus());
  }
  document.querySelectorAll('.filter-tab').forEach(button=>button.onclick=()=>{document.querySelectorAll('.filter-tab').forEach(tab=>tab.classList.remove('selected'));button.classList.add('selected');state.sort=button.dataset.sort;loadArticles();});

  function requireUser(action){if(!state.user){authDialog('register');return;}action();}
  function createDialog(article=null){
    requireUser(()=>{
      const editing=Boolean(article),draftKey=`sbornik.draft.${state.user.id}.${editing?`article-${article.id}`:'new'}`;
      let draft={};try{draft=JSON.parse(localStorage.getItem(draftKey)||'{}')||{};}catch{}
      const initialTitle=draft.title??article?.title??'',initialBody=draft.body??article?.body??'',initialCategory=draft.category??article?.category??'Другое',initialTags=draft.tags??(article?.tags||[]).join(', ');
      showModal(`${closeButton()}<div class="eyebrow">${editing?'ОТРЕДАКТИРУЙТЕ':'НОВАЯ ПУБЛИКАЦИЯ'}</div><h2>${editing?'Редактировать статью':'Поделитесь своей идеей'}</h2><input class="editor-title" id="editor-title" placeholder="Название статьи" maxlength="140" value="${escapeHtml(initialTitle)}"><div class="article-meta-fields"><label>Категория<select id="editor-category">${CATEGORIES.map(category=>`<option value="${escapeHtml(category)}"${category===initialCategory?' selected':''}>${escapeHtml(category)}</option>`).join('')}</select></label><label>Теги через запятую<input id="editor-tags" maxlength="300" placeholder="например: экзамены, советы" value="${escapeHtml(initialTags)}"></label></div><div class="editor-tools"><button class="tool-btn" type="button" data-command="bold"><b>B</b></button><button class="tool-btn" type="button" data-command="italic"><i>I</i></button><button class="tool-btn" type="button" data-command="underline"><u>U</u></button><button class="tool-btn" type="button" data-command="insertUnorderedList">• Список</button><button class="tool-btn" type="button" data-command="formatBlock" data-value="blockquote">❝ Цитата</button><button class="tool-btn" type="button" id="add-image">▧ Фото</button><input type="file" id="article-image" accept="image/png,image/jpeg,image/webp,image/gif" hidden></div><div class="editor-body" id="editor-body" contenteditable="true" data-placeholder="Начните писать… делитесь опытом, рассказывайте истории, помогайте другим.">${initialBody}</div><div class="form-error" id="editor-error"></div><div class="editor-footer"><span id="draft-status" class="draft-status"></span><button class="button primary" id="publish-button">${editing?'Сохранить':'Опубликовать'} <span>↗</span></button></div>`,true);
      bindClose();let draftTimer;const saveDraftNow=()=>{clearTimeout(draftTimer);const titleInput=$('#editor-title'),bodyEditor=$('#editor-body');if(!titleInput||!bodyEditor)return;try{localStorage.setItem(draftKey,JSON.stringify({title:titleInput.value,body:bodyEditor.innerHTML,category:$('#editor-category').value,tags:$('#editor-tags').value,savedAt:Date.now()}));}catch{}};activeDraftSaver=saveDraftNow;const saveDraft=()=>{clearTimeout(draftTimer);$('#draft-status').textContent='Сохраняю…';draftTimer=setTimeout(()=>{saveDraftNow();if($('#draft-status'))$('#draft-status').textContent='Черновик сохранён';},350);};
      $('#editor-title').addEventListener('input',saveDraft);$('#editor-body').addEventListener('input',saveDraft);$('#editor-category').addEventListener('change',saveDraft);$('#editor-tags').addEventListener('input',saveDraft);
      document.querySelectorAll('.tool-btn[data-command]').forEach(button=>button.onclick=()=>{document.execCommand(button.dataset.command,false,button.dataset.value||null);$('#editor-body').focus();saveDraft();});
      $('#add-image').onclick=()=>$('#article-image').click();
      $('#article-image').onchange=async e=>{const file=e.target.files[0];if(!file)return;if(file.size>3*1024*1024){$('#editor-error').textContent='Файл должен быть меньше 3 МБ.';return;}try{const result=await api('/images',{method:'POST',body:JSON.stringify({data:await fileData(file)})});document.execCommand('insertHTML',false,`<p><img src="${escapeHtml(result.url)}" alt="${escapeHtml(file.name)}"></p>`);$('#editor-body').focus();saveDraft();}catch(error){$('#editor-error').textContent=error.message;}};
      $('#publish-button').onclick=async()=>{const title=$('#editor-title').value.trim(),body=$('#editor-body').innerHTML,category=$('#editor-category').value,tags=$('#editor-tags').value.split(',').map(tag=>tag.trim()).filter(Boolean);const button=$('#publish-button');if(!title||plainText(body).length<1){$('#editor-error').textContent='Добавьте заголовок и текст статьи.';return;}button.disabled=true;button.textContent='Сохраняем…';try{const payload=JSON.stringify({title,body,category,tags});if(editing)await api(`/articles/${article.id}`,{method:'PUT',body:payload});else await api('/articles',{method:'POST',body:payload});localStorage.removeItem(draftKey);activeDraftSaver=null;closeModal();await loadArticles();notify(editing?'Статья обновлена.':'Статья опубликована.');}catch(error){$('#editor-error').textContent=error.message;button.disabled=false;button.innerHTML=editing?'Сохранить':'Опубликовать <span>↗</span>';}};
    });
  }
  $('#create-button').onclick=()=>createDialog();$('#hero-create').onclick=()=>createDialog();$('#empty-create').onclick=()=>createDialog();

  function reportDialog(target,articleId,commentId){
    if(!state.user){authDialog('login');return;}
    showModal(`${closeButton()}<div class="eyebrow">ОБРАТНАЯ СВЯЗЬ</div><h2>Сообщить о нарушении</h2><p class="modal-sub">Опишите ситуацию — сообщение попадёт владельцу сайта на проверку.</p><form id="report-form"><div class="form-row"><div class="form-field"><label for="report-name">Имя автора</label><input id="report-name" name="targetName" maxlength="100" required value="${escapeHtml(fullName(target))}"></div><div class="form-field"><label for="report-login">Логин автора</label><input id="report-login" name="targetLogin" maxlength="24" required value="${escapeHtml(target.login)}"></div></div><div class="form-field"><label for="report-reason">Что произошло?</label><textarea id="report-reason" name="reason" rows="5" maxlength="1500" placeholder="Опишите причину жалобы" required></textarea></div><div class="form-error" id="report-error"></div><button class="button primary modal-submit" type="submit">Отправить сообщение</button></form>`,false);bindClose();
    $('#report-form').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget,button=$('.modal-submit',form);button.disabled=true;button.textContent='Отправляем…';const values=Object.fromEntries(new FormData(form));try{const result=await api('/reports',{method:'POST',body:JSON.stringify({...values,articleId,commentId})});showModal(`${closeButton()}<div class="report-success-mark">✓</div><h2>Спасибо, сообщение получено</h2><p class="modal-sub">Владелец сайта проверит его. Номер обращения: <strong>#${result.ticketId}</strong>.</p><button class="button primary modal-submit" id="report-done">Готово</button>`);bindClose();$('#report-done').onclick=closeModal;}catch(error){$('#report-error').textContent=error.message;button.disabled=false;button.textContent='Отправить сообщение';}};
  }
  async function submitComment(event,articleId,parentId){
    event.preventDefault();if(!state.user){authDialog('login');return;}
    const form=event.currentTarget,input=$('input',form),button=$('button',form),text=input.value.trim();if(!text)return;button.disabled=true;
    try{await api(`/articles/${articleId}/comments`,{method:'POST',body:JSON.stringify({text,parentId})});input.value='';await loadComments(articleId);await loadArticles();}
    catch(error){notify(error.message);}finally{button.disabled=false;}
  }
  async function openArticle(id, matchedArticle=null){
    try{const article=matchedArticle||state.articles.find(item=>item.id===id);if(!article)return;state.activeArticle=article;
      const own=state.user&&state.user.id===article.author.id;
      showModal(`${closeButton()}<div class="eyebrow">${escapeHtml(article.category||'Статья')} · ${escapeHtml(timeLabel(article.createdAt))}</div><h1 class="article-detail-title">${escapeHtml(article.title)}</h1><div class="detail-author">${avatar(article.author)}<button class="author-profile-link" id="article-author">${escapeHtml(fullName(article.author))} <span>@${escapeHtml(article.author.login)}</span></button></div><div class="detail-tags">${(article.tags||[]).map(tag=>`<span class="tag-label">#${escapeHtml(tag)}</span>`).join('')}</div><div class="detail-actions"><button class="small-action like-action${article.liked?' liked':''}" id="detail-like" aria-pressed="${Boolean(article.liked)}">♥ ${article.likeCount||0}</button><button class="small-action${article.bookmarked?' saved':''}" id="detail-bookmark" aria-pressed="${Boolean(article.bookmarked)}">${article.bookmarked?'В закладках':'В закладки'}</button><button class="small-action" id="report-article">Пожаловаться</button>${own?'<button class="small-action" id="edit-article">Изменить</button><button class="small-action danger-action" id="delete-article">Удалить</button>':''}</div><div class="detail-content">${article.body}</div><h3 class="comments-title">Обсуждение · ${article.commentCount||0}</h3><div id="comments-list"><div class="loading-card"><span class="spinner"></span> Загружаем комментарии…</div></div>${state.user?'<form class="comment-form" id="comment-form"><input id="comment-input" maxlength="2000" placeholder="Напишите комментарий…" required><button type="submit" aria-label="Отправить">↗</button></form>':'<p class="modal-sub">Войдите, чтобы оставить комментарий.</p><button class="button outline" id="comment-login">Войти</button>'}`,true);
      bindClose();$('#article-author').onclick=()=>openAuthor(article.author.login);$('#detail-like').onclick=e=>toggleLike(article.id,e.currentTarget);$('#detail-bookmark').onclick=e=>toggleBookmark(article.id,e.currentTarget);$('#report-article').onclick=()=>reportDialog(article.author,article.id,null);$('#edit-article')?.addEventListener('click',()=>createDialog(article));$('#delete-article')?.addEventListener('click',async()=>{if(!confirm('Удалить эту статью?'))return;try{await api(`/articles/${id}`,{method:'DELETE'});closeModal();await loadArticles();notify('Статья удалена.');}catch(error){notify(error.message);}});
      $('#comment-login')?.addEventListener('click',()=>authDialog('login'));
      $('#comment-form')?.addEventListener('submit',event=>submitComment(event,id,null));
      await loadComments(id);
    }catch(error){notify(error.message);}
  }
  async function loadComments(id){
    const result=await api(`/articles/${id}/comments`),host=$('#comments-list');if(!host)return;
    if(!result.comments.length){host.innerHTML='<p class="modal-sub">Пока никто не прокомментировал эту статью.</p>';return;}
    const children=new Map();for(const comment of result.comments){const key=comment.parentId||0;if(!children.has(key))children.set(key,[]);children.get(key).push(comment);}
    const renderThread=(parentId=0,depth=0)=>(children.get(parentId)||[]).map(comment=>`<div class="comment${depth?' nested-comment':''}" data-comment-id="${comment.id}">${avatar(comment.author)}<div class="comment-main"><div class="comment-head"><button class="comment-author">${escapeHtml(fullName(comment.author))}</button><span>@${escapeHtml(comment.author.login)} · ${escapeHtml(timeLabel(comment.createdAt))}</span></div><div class="comment-text">${escapeHtml(comment.text)}</div><div class="comment-actions">${state.user?'<button type="button" class="reply-toggle">Ответить</button>':''}<button type="button" class="report-comment">Пожаловаться</button></div>${state.user?'<form class="reply-form hidden"><input maxlength="2000" placeholder="Написать ответ…" required><button type="submit">Отправить</button></form>':''}<div class="comment-replies">${depth<5?renderThread(comment.id,depth+1):''}</div></div></div>`).join('');
    host.innerHTML=renderThread();
    host.querySelectorAll('.comment').forEach(node=>{
      const comment=result.comments.find(item=>item.id===Number(node.dataset.commentId));
      $('.comment-author',node)?.addEventListener('click',()=>openAuthor(comment.author.login));
      $('.report-comment',node)?.addEventListener('click',()=>reportDialog(comment.author,id,comment.id));
      const toggle=$('.reply-toggle',node),form=$('.reply-form',node);toggle?.addEventListener('click',()=>{form.classList.toggle('hidden');if(!form.classList.contains('hidden'))$('input',form).focus();});
      form?.addEventListener('submit',event=>submitComment(event,id,comment.id));
    });
  }

  function connectRealtime(){
    if(!apiBase||!('EventSource' in window))return;
    const stream=new EventSource(`${apiBase}/api/events`);
    stream.addEventListener('articles-changed',async event=>{
      let change;try{change=JSON.parse(event.data);}catch{return;}
      await loadArticles();
      if(state.activeArticle?.id===change.id){
        if(change.action==='deleted'){closeModal();notify('Эта статья была удалена.');}
        else if(change.action==='updated'){const updated=state.articles.find(article=>article.id===change.id);if(updated)openArticle(updated.id,updated);}
        else if(change.action==='liked'){const updated=state.articles.find(article=>article.id===change.id);if(updated){state.activeArticle=updated;const button=$('#detail-like');if(button){button.innerHTML=`♥ ${updated.likeCount}`;button.classList.toggle('liked',updated.liked);button.setAttribute('aria-pressed',String(updated.liked));}}}
      }
    });
    stream.addEventListener('comments-changed',async event=>{
      let change;try{change=JSON.parse(event.data);}catch{return;}
      await loadArticles();
      if(state.activeArticle?.id===change.articleId){await loadComments(change.articleId);const current=state.articles.find(article=>article.id===change.articleId);const title=$('.comments-title');if(current&&title)title.textContent=`Обсуждение · ${current.commentCount}`;}
    });
  }
  async function init(){renderHeader();if(apiBase){try{const result=await api('/me');state.user=result.user;if(state.token&&!result.user){state.token='';localStorage.removeItem('sbornik.token');}renderHeader();}catch{}}renderTaxonomy();loadArticles();connectRealtime();}
  init();
})();
