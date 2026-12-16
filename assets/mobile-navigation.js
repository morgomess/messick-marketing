(function(){
  const button=document.getElementById('hamburger'), links=document.getElementById('navLinks');
  if(!button||!links)return;
  function setOpen(open,returnFocus){
    links.classList.toggle('open',open);
    button.setAttribute('aria-expanded',String(open));
    button.setAttribute('aria-label',open?'Close menu':'Open menu');
    if(returnFocus)button.focus();
  }
  setOpen(false,false);
  button.addEventListener('click',()=>setOpen(!links.classList.contains('open'),false));
  links.addEventListener('click',event=>{if(event.target.closest('a'))setOpen(false,false)});
  document.addEventListener('click',event=>{if(links.classList.contains('open')&&!links.contains(event.target)&&!button.contains(event.target))setOpen(false,false)});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&links.classList.contains('open'))setOpen(false,true)});
  window.addEventListener('resize',()=>{if(window.innerWidth>960&&links.classList.contains('open'))setOpen(false,false)});
})();
