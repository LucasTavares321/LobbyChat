function registerChatPreferences(app,{getDb,saveData,requireAuth,requireActiveUser,findFriendById}){
 app.get('/api/chat/preferences',requireAuth,(q,r)=>r.json({preferences:q.user.chatPreferences||{}}));
 app.patch('/api/chat/:friendId/preferences',requireAuth,requireActiveUser,(q,r)=>{if(!findFriendById(q.user.id,q.params.friendId))return r.status(404).json({message:'Conversa não encontrada.'});const b=q.body;if((b.theme!==undefined&&!['default','purple','blue','green'].includes(b.theme))||['muted','blocked'].some(k=>b[k]!==undefined&&typeof b[k]!=='boolean'))return r.status(400).json({message:'Preferência inválida.'});q.user.chatPreferences ||= {};const current=q.user.chatPreferences[q.params.friendId] ||= {theme:'default',muted:false,blocked:false};for(const key of ['theme','muted','blocked'])if(b[key]!==undefined)current[key]=b[key];saveData();r.json({preferences:q.user.chatPreferences});});
}
module.exports={registerChatPreferences};
