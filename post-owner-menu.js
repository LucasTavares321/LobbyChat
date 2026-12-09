document.addEventListener('click',async event=>{
 const button=event.target.closest('[data-owner-post-privacy],[data-owner-post-delete]');
 if(!button){if(!event.target.closest('.owner-post-menu'))document.querySelectorAll('.owner-post-menu[open]').forEach(menu=>menu.open=false);return;}
 if(!requireLogin())return;
 const privacy=button.hasAttribute('data-owner-post-privacy'),id=button.dataset.ownerPostPrivacy||button.dataset.ownerPostDelete;
 if(!privacy&&!window.confirm('Excluir este post e suas mídias? Esta ação não pode ser desfeita.'))return;
 button.disabled=true;
 try{const data=await api('/api/posts/'+encodeURIComponent(id)+(privacy?'/privacy':''),{method:privacy?'PATCH':'DELETE'});state.posts=data.posts||state.posts;state.profilePosts=data.ownPosts||state.profilePosts;const own=(data.ownPosts||[]).find(p=>String(p.id)===String(id));state.publicProfilePosts=(state.publicProfilePosts||[]).flatMap(p=>String(p.id)!==String(id)?[p]:own?[own]:[]);await refreshFeedSearch();renderProfilePosts();if(state.publicProfile)renderPublicProfilePosts(state.publicProfile,state.publicProfilePosts||[]);showToast(privacy?'Privacidade do post atualizada.':'Post excluído.');}catch(error){showToast(error.message);}finally{button.disabled=false;}
});
document.addEventListener('keydown',event=>{if(event.key==='Escape')document.querySelectorAll('.owner-post-menu[open]').forEach(menu=>menu.open=false);});
