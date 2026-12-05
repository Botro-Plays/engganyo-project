
(function(){
  var t=document.getElementById('navToggle'),s=document.getElementById('scrim');
  if(t){t.addEventListener('click',function(){document.body.classList.toggle('nav-open')});}
  if(s){s.addEventListener('click',function(){document.body.classList.remove('nav-open')});}
  var q=document.getElementById('navSearch');
  if(q){q.addEventListener('input',function(){
    var v=q.value.toLowerCase();
    document.querySelectorAll('.navlink').forEach(function(a){
      a.style.display=a.textContent.toLowerCase().indexOf(v)>-1?'':'none';
    });
    document.querySelectorAll('.navgroup').forEach(function(g){
      var any=[].some.call(g.querySelectorAll('.navlink'),function(a){return a.style.display!=='none'});
      g.style.display=any?'':'none';
    });
  });}
})();
