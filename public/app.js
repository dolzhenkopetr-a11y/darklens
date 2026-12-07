(() => {
  const configured = String(window.SBORNIK_API_URL || '').trim().replace(/\/$/, '');
  const apiBase = configured && !configured.includes('REPLACE-WITH-YOUR') ? configured : '';
  const $ = (selector, root = document) => root.querySelector(selector);
  const state = { user: null, token: localStorage.getItem('sbornik.token') || '', articles: [], sort: 'new', query: '', activeArticle: null };
  const modal = $('#modal'), backdrop = $('#modal-backdrop'), toast = $('#toast');
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const initials = user => `${user?.firstName?.[0] || user?.login?.[0] || '?'}${user?.lastName?.[0] || ''}`.toUpperCase();
  const avatar = (user, size = '') => `<span class="avatar ${size}">${user?.avatar ? `<img src="${escapeHtml(user.avatar)}" alt="">` : escapeHtml(initials(user))}</span>`;
  const fullName = user => `${user?.firstName || ''} ${user?.lastName || ''}`.trim() || user?.login || 'Читатель';
  const timeLabel = value => { const date = new Date(String(value).replace(' ', 'T') + (String(value).includes('Z') ? '' : 'Z')); if (Number.isNaN(+date)) return ''; return new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short'}).format(date); };
  const plainText = html => { const node=document.createElement('div'); node.innerHTML=html || ''; return (node.textContent || '').replace(/\s+/g,' ').trim(); };
  let toastTimer;
  function notify(message) { toast.textContent = message; toast.classList.add('visible'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>toast.classList.remove('visible'),3000); }
  async function api(path, options = {}) {
    if (!apiBase) throw new Error('Сервер ещё не подключён. Укажите адрес Cloudflare в public/api-config.js и обновите сайт.');
    const response = await fetch(`${apiBase}/api${path}`, { ...options, headers:{ ...(state.token ? { Authorization:`Bearer ${state.token}` } : {}), ...(options.body ? {'Content-Type':'application/json'} : {}), ...(options.headers || {}) } });
    let data = {}; try { data=await response.json(); } catch {}
    if (!response.ok) throw new Error(data.error || `Ошибка запроса (${response.status})`);
    return data;
  }
  function showModal(content, wide = false) { modal.className=`modal${wide?' wide':''}`; modal.innerHTML=content; backdrop.classList.remove('hidden'); document.body.style.overflow='hidden'; }
  function closeModal() { backdrop.classList.add('hidden'); document.body.style.overflow=''; state.activeArticle=null; }
  backdrop.addEventListener('click', event => { if(event.target===backdrop) closeModal(); });
  document.addEventListener('keydown', event => { if(event.key==='Escape') closeModal(); if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){event.preventDefault();$('#search').focus();} });
  function closeButton(){return '<button class="modal-close" type="button" aria-label="Закрыть">×</button>';}
  function bindClose(){const button=$('.modal-close'); if(button)button.onclick=closeModal;}

  function renderHeader() {
    const host=$('#header-actions');
    host.innerHTML=state.user ? `<button class="profile-button" id="profile-button">${avatar(state.user,'sm')}<span>${escapeHtml(state.user.firstName)}</span><span>⌄</span></button>` : '<button class="login-button" id="login-button">Войти</button><button class="signup-button" id="signup-button">Создать аккаунт</button>';
    $('#login-button')?.addEventListener('click',()=>authDialog('login'));
    $('#signup-button')?.addEventListener('click',()=>authDialog('register'));
    $('#profile-button')?.addEventListener('click',profileDialog);
  }
  function authDialog(mode) {
    const register=mode==='register';
    showModal(`${closeButton()}<div class="eyebrow">СООБЩЕСТВО АВТОРОВ</div><h2>${register?'Создать аккаунт':'С возвращением'}</h2><p class="modal-sub">${register?'Присоединяйтесь и делитесь тем, что знаете.':'Войдите, чтобы публиковать статьи и обсуждать их.'}</p><form id="auth-form">${register?'<div class="form-row"><div class="form-field"><label for="first-name">Имя</label><input id="first-name" name="firstName" autocomplete="given-name" required maxlength="50"></div><div class="form-field"><label for="last-name">Фамилия</label><input id="last-name" name="lastName" autocomplete="family-name" required maxlength="50"></div></div>':''}<div class="form-field"><label for="auth-login">Логин</label><input id="auth-login" name="login" autocomplete="username" minlength="3" maxlength="24" required></div><div class="form-field"><label for="auth-password">Пароль</label><input id="auth-password" name="password" type="password" autocomplete="${register?'new-password':'current-password'}" minlength="8" maxlength="128" required>${register?'<small style="color:#999;font-size:10px">Не менее 8 символов</small>':''}</div><div class="form-error" id="form-error"></div><button class="button primary modal-submit" type="submit">${register?'Зарегистрироваться':'Войти'}</button></form><p class="switch-auth">${register?'Уже есть аккаунт?':'Впервые здесь?'} <button type="button" id="switch-auth">${register?'Войти':'Создать аккаунт'}</button></p><div class="notice">Аккаунты и материалы хранятся на компьютере владельца сайта.</div>`);
    bindClose(); $('#switch-auth').onclick=()=>authDialog(register?'login':'register');
    $('#auth-form').onsubmit=async event=>{event.preventDefault();const form=new FormData(event.currentTarget);const button=$('.modal-submit');button.disabled=true;button.textContent='Подождите…';$('#form-error').textContent='';try{const result=await api(register?'/auth/register':'/auth/login',{method:'POST',body:JSON.stringify(Object.fromEntries(form))});state.user=result.user;state.token=result.token;localStorage.setItem('sbornik.token',state.token);renderHeader();closeModal();notify(register?'Аккаунт создан. Добро пожаловать!':'Вы вошли в аккаунт.');}catch(error){$('#form-error').textContent=error.message;button.disabled=false;button.textContent=register?'Зарегистрироваться':'Войти';}};
  }
  function profileDialog(){
    showModal(`${closeButton()}<div class="eyebrow">ВАШ ПРОФИЛЬ</div><h2>${escapeHtml(fullName(state.user))}</h2><p class="modal-sub">@${escapeHtml(state.user.login)} · участник сборника</p><div class="profile-avatar-wrap">${avatar(state.user,'lg')}<label for="avatar-file">Загрузить аватар<input type="file" id="avatar-file" accept="image/png,image/jpeg,image/webp,image/gif"></label></div><div class="form-error" id="profile-error"></div><button class="button outline" id="logout-button" style="width:100%;margin-top:8px">Выйти из аккаунта</button><div class="notice">Изображения до 3 МБ. Профиль и аватар хранятся на сервере владельца сайта.</div>`);
    bindClose();$('#logout-button').onclick=async()=>{try{await api('/auth/logout',{method:'POST'});}catch{}state.user=null;state.token='';localStorage.removeItem('sbornik.token');renderHeader();closeModal();notify('Вы вышли из аккаунта.');};
    $('#avatar-file').onchange=async event=>{const file=event.target.files[0];if(!file)return;if(file.size>3*1024*1024){$('#profile-error').textContent='Файл должен быть меньше 3 МБ.';return;}const data=await fileData(file);try{const result=await api('/profile/avatar',{method:'POST',body:JSON.stringify({data})});state.user.avatar=result.avatar;renderHeader();profileDialog();notify('Аватар обновлён.');}catch(error){$('#profile-error').textContent=error.message;}};
  }
  const fileData=file=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});

  async function loadArticles(){
    const grid=$('#article-grid'); if(!apiBase){grid.innerHTML='<div class="loading-card">Подключите адрес сервера в <b>public/api-config.js</b>, чтобы загрузить статьи.</div>';return;}
    grid.innerHTML='<div class="loading-card"><span class="spinner"></span> Загружаем сборник…</div>';
    try{const result=await api(`/articles?q=${encodeURIComponent(state.query)}`);state.articles=result.articles;renderArticles();}
    catch(error){grid.innerHTML=`<div class="loading-card">${escapeHtml(error.message)}<br><br><button class="button outline" id="retry-load">Повторить</button></div>`;$('#retry-load').onclick=loadArticles;}
  }
  function renderArticles(){
    const grid=$('#article-grid'), empty=$('#empty-state');let list=[...state.articles];
    if(state.sort==='popular')list.sort((a,b)=>b.commentCount-a.commentCount || new Date(b.createdAt)-new Date(a.createdAt));
    grid.innerHTML='';empty.classList.toggle('hidden',list.length>0);
    if(!list.length)return;
    for(const article of list){const excerpt=plainText(article.body);const card=document.createElement('article');card.className='article-card';card.tabIndex=0;card.setAttribute('role','button');card.setAttribute('aria-label',`Открыть статью ${article.title}`);card.innerHTML=`<div class="article-meta">${avatar(article.author)}<span class="author">${escapeHtml(fullName(article.author))}</span><span>·</span><span>${escapeHtml(timeLabel(article.createdAt))}</span></div><h3>${escapeHtml(article.title)}</h3><p class="article-excerpt">${escapeHtml(excerpt || 'Откройте статью, чтобы прочитать её полностью.')}</p><div class="article-footer"><span class="comments">▤ ${article.commentCount} ${pluralComments(article.commentCount)}</span><span class="arrow">↗</span></div>`;card.onclick=()=>openArticle(article.id);card.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openArticle(article.id);}};grid.appendChild(card);}
  }
  function pluralComments(n){const mod10=n%10,mod100=n%100;return mod10===1&&mod100!==11?'комментарий':mod10>=2&&mod10<=4&&(mod100<12||mod100>14)?'комментария':'комментариев';}
  let searchTimer;$('#search').addEventListener('input',event=>{state.query=event.target.value.trim();clearTimeout(searchTimer);searchTimer=setTimeout(loadArticles,260);});
  document.querySelectorAll('.filter-tab').forEach(button=>button.onclick=()=>{document.querySelectorAll('.filter-tab').forEach(tab=>tab.classList.remove('selected'));button.classList.add('selected');state.sort=button.dataset.sort;renderArticles();});

  function requireUser(action){if(!state.user){authDialog('register');return;}action();}
  function createDialog(article=null){
    requireUser(()=>{
      const editing=Boolean(article);
      showModal(`${closeButton()}<div class="eyebrow">${editing?'ОТРЕДАКТИРУЙТЕ':'НОВАЯ ПУБЛИКАЦИЯ'}</div><h2>${editing?'Редактировать статью':'Поделитесь своей идеей'}</h2><input class="editor-title" id="editor-title" placeholder="Название статьи" maxlength="140" value="${escapeHtml(article?.title||'')}"><div class="editor-tools"><button class="tool-btn" type="button" data-command="bold"><b>B</b></button><button class="tool-btn" type="button" data-command="italic"><i>I</i></button><button class="tool-btn" type="button" data-command="underline"><u>U</u></button><button class="tool-btn" type="button" data-command="insertUnorderedList">• Список</button><button class="tool-btn" type="button" data-command="formatBlock" data-value="blockquote">❝ Цитата</button><button class="tool-btn" type="button" id="add-image">▧ Фото</button><input type="file" id="article-image" accept="image/png,image/jpeg,image/webp,image/gif" hidden></div><div class="editor-body" id="editor-body" contenteditable="true" data-placeholder="Начните писать… делитесь опытом, рассказывайте истории, помогайте другим.">${article?.body||''}</div><div class="form-error" id="editor-error"></div><div class="editor-footer"><span class="editor-hint">Текст, форматирование и изображения · до 3 МБ</span><button class="button primary" id="publish-button">${editing?'Сохранить':'Опубликовать'} <span>↗</span></button></div>`,true);
      bindClose();document.querySelectorAll('.tool-btn[data-command]').forEach(button=>button.onclick=()=>{document.execCommand(button.dataset.command,false,button.dataset.value||null);$('#editor-body').focus();});
      $('#add-image').onclick=()=>$('#article-image').click();
      $('#article-image').onchange=async e=>{const file=e.target.files[0];if(!file)return;if(file.size>3*1024*1024){$('#editor-error').textContent='Файл должен быть меньше 3 МБ.';return;}try{const result=await api('/images',{method:'POST',body:JSON.stringify({data:await fileData(file)})});document.execCommand('insertHTML',false,`<p><img src="${escapeHtml(result.url)}" alt="${escapeHtml(file.name)}"></p>`);$('#editor-body').focus();}catch(error){$('#editor-error').textContent=error.message;}};
      $('#publish-button').onclick=async()=>{const title=$('#editor-title').value.trim(),body=$('#editor-body').innerHTML;const button=$('#publish-button');if(!title||plainText(body).length<1){$('#editor-error').textContent='Добавьте заголовок и текст статьи.';return;}button.disabled=true;button.textContent='Сохраняем…';try{if(editing)await api(`/articles/${article.id}`,{method:'PUT',body:JSON.stringify({title,body})});else await api('/articles',{method:'POST',body:JSON.stringify({title,body})});closeModal();await loadArticles();notify(editing?'Статья обновлена.':'Статья опубликована.');}catch(error){$('#editor-error').textContent=error.message;button.disabled=false;button.innerHTML=editing?'Сохранить':'Опубликовать <span>↗</span>';}};
    });
  }
  $('#create-button').onclick=()=>createDialog();$('#hero-create').onclick=()=>createDialog();$('#empty-create').onclick=()=>createDialog();

  async function openArticle(id){
    try{const article=state.articles.find(item=>item.id===id);if(!article)return;state.activeArticle=article;
      const own=state.user&&state.user.id===article.author.id;
      showModal(`${closeButton()}<div class="eyebrow">СТАТЬЯ · ${escapeHtml(timeLabel(article.createdAt))}</div><h1 class="article-detail-title">${escapeHtml(article.title)}</h1><div class="detail-author">${avatar(article.author)}<span>Автор: <strong>${escapeHtml(fullName(article.author))}</strong> · @${escapeHtml(article.author.login)}</span></div>${own?`<div class="detail-actions"><button class="small-action" id="edit-article">Изменить статью</button><button class="small-action" id="delete-article">Удалить</button></div>`:''}<div class="detail-content">${article.body}</div><h3 class="comments-title">Обсуждение</h3><div id="comments-list"><div class="loading-card">Загружаем комментарии…</div></div>${state.user?'<form class="comment-form" id="comment-form"><input id="comment-input" maxlength="2000" placeholder="Оставить комментарий…" required><button type="submit" aria-label="Отправить">↗</button></form>':'<p class="modal-sub">Войдите, чтобы оставить комментарий.</p><button class="button outline" id="comment-login">Войти</button>'}`,true);
      bindClose();$('#edit-article')?.addEventListener('click',()=>createDialog(article));$('#delete-article')?.addEventListener('click',async()=>{if(!confirm('Удалить эту статью?'))return;try{await api(`/articles/${id}`,{method:'DELETE'});closeModal();await loadArticles();notify('Статья удалена.');}catch(error){notify(error.message);}});
      $('#comment-login')?.addEventListener('click',()=>authDialog('login'));
      $('#comment-form')?.addEventListener('submit',async event=>{event.preventDefault();const input=$('#comment-input');const button=$('button',event.currentTarget);button.disabled=true;try{await api(`/articles/${id}/comments`,{method:'POST',body:JSON.stringify({text:input.value})});input.value='';await loadComments(id);await loadArticles();}catch(error){notify(error.message);}finally{button.disabled=false;}});
      await loadComments(id);
    }catch(error){notify(error.message);}
  }
  async function loadComments(id){const result=await api(`/articles/${id}/comments`);const host=$('#comments-list');if(!host)return;if(!result.comments.length){host.innerHTML='<p class="modal-sub">Пока нет комментариев. Начните обсуждение.</p>';return;}host.innerHTML=result.comments.map(comment=>`<div class="comment">${avatar(comment.author)}<div class="comment-main"><div class="comment-head"><strong>${escapeHtml(fullName(comment.author))}</strong>@${escapeHtml(comment.author.login)} · ${escapeHtml(timeLabel(comment.createdAt))}</div><div class="comment-text">${escapeHtml(comment.text)}</div></div></div>`).join('');}

  async function init(){renderHeader();if(apiBase){try{const result=await api('/me');state.user=result.user;if(state.token&&!result.user){state.token='';localStorage.removeItem('sbornik.token');}renderHeader();}catch{}}loadArticles();}
  init();
})();
