const BASE="https://muxxlewtqhpckhoqeinn.supabase.co/functions/v1/";
const URLS={fixture:BASE+"get_fixture",submit:BASE+"submit_availability",home:BASE+"parent_home",manage:BASE+"manage_submission",family:BASE+"manage_parent_family",calendar:BASE+"parent_calendar"};
const params=new URLSearchParams(location.search);let fixtureToken=params.get("fixture"),groups=[],parentName="",parentPin="",mode="new",activeFixture=null,activeSubmission=null,parentFixtures=[],parentHomeCards=[],activeEventFilter="all";
let lockHeartbeatTimer=null,activeLockToken=null,editLockLost=false,familyInviteToken=params.get("family_invite");
let activeParentTab="home",availabilityReturnTab="home",savedChildren=[],activeAgeGroups=[],currentParentId=null,parentAnnouncements=[];
const communicationId=params.get("communication");
const el=id=>document.getElementById(id);
const loading=el("loading"),home=el("parent-home"),events=el("events-section"),fixtureBox=el("fixture"),formBox=el("availability-form"),message=el("message"),childrenBox=el("children"),successModal=el("success-modal");
function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[c]));}
function date(v){return new Date(String(v).slice(0,10)+"T12:00:00").toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long",year:"numeric"});}
function availabilitySummary(sub){
 const children=Array.isArray(sub?.match_availability)?sub.match_availability:[];
 if(!children.length)return {label:"Awaiting response",className:"status-pending"};
 const counts={available:0,unavailable:0,unsure:0};
 children.forEach(child=>{if(Object.prototype.hasOwnProperty.call(counts,child.availability))counts[child.availability]++;});
 const parts=[];
 for(const [key,label] of [["available","Available"],["unavailable","Unavailable"],["unsure","Unsure"]]){
  const n=counts[key];if(n)parts.push((children.length>1?n+" ":"")+label);
 }
 const state=counts.available&&counts.unavailable?"status-mixed":counts.available?"status-available":counts.unavailable?"status-unavailable":"status-unsure";
 return {label:parts.join(" · "),className:state};
}
function mapsUrl(address){
 const value=String(address||"").trim();
 return value?"https://www.google.com/maps/dir/?api=1&destination="+encodeURIComponent(value):"";
}
function hide(){[loading,home,events,fixtureBox,formBox,message,successModal].forEach(x=>x.hidden=true);}
function showAvailability(){availabilityReturnTab=activeParentTab;hide();events.hidden=false;document.querySelectorAll(".parent-view").forEach(view=>view.hidden=true);formBox.hidden=false;const summary=el("availability-event-summary");if(summary&&activeFixture){const parts=[activeFixture.opposition,date(activeFixture.fixture_date),activeFixture.fixture_type==="home"?"Home":"Away"];if(activeFixture.kick_off_time)parts.push(activeFixture.kick_off_time.slice(0,5));summary.textContent=parts.filter(Boolean).join(" · ");summary.hidden=false;}else if(summary){summary.hidden=true;summary.textContent="";}document.querySelectorAll("[data-parent-tab]").forEach(button=>{const active=button.dataset.parentTab==="fixtures";button.classList.toggle("active",active);if(active)button.setAttribute("aria-current","page");else button.removeAttribute("aria-current");});window.scrollTo({top:0,behavior:"instant"});}
function showFormFeedback(text,type="error"){const box=el("form-feedback");box.textContent=text;box.classList.toggle("is-success",type==="success");box.classList.toggle("is-error",type!=="success");box.hidden=false;}
function showSuccessPopup(text){el("success-message-text").textContent=text;successModal.hidden=false;el("success-ok").focus();}
let actionModalCallback=null;
function showActionModal({eyebrow="CONFIRM ACTION",title,message,confirmLabel="Confirm",danger=false,requireText="",inputLabel="Type to confirm",onConfirm}){
 const modal=el("action-modal");
 el("action-modal-eyebrow").textContent=eyebrow;
 el("action-modal-title").textContent=title;
 el("action-modal-message").textContent=message;
 const inputWrap=el("action-modal-input-wrap"),input=el("action-modal-input"),confirm=el("action-modal-confirm");
 inputWrap.hidden=!requireText;input.value="";input.required=!!requireText;input.dataset.requiredText=requireText;
 el("action-modal-input-label").textContent=inputLabel;
 confirm.textContent=confirmLabel;confirm.classList.toggle("is-danger",!!danger);confirm.disabled=!!requireText;
 actionModalCallback=onConfirm;
 modal.hidden=false;document.body.classList.add("modal-open");
 if(requireText)input.focus();else confirm.focus();
}
function closeActionModal(){
 el("action-modal").hidden=true;document.body.classList.remove("modal-open");
 actionModalCallback=null;
}
el("action-modal-cancel")?.addEventListener("click",closeActionModal);
el("action-modal-close")?.addEventListener("click",closeActionModal);
el("action-modal-input")?.addEventListener("input",event=>{
 const input=event.currentTarget;
 el("action-modal-confirm").disabled=input.value!==input.dataset.requiredText;
});
el("action-modal-confirm")?.addEventListener("click",async()=>{
 const callback=actionModalCallback;if(!callback)return;
 if(el("action-modal-input-wrap").hidden){actionModalCallback=null;await callback();return;}
 if(el("action-modal-input").value!==el("action-modal-input").dataset.requiredText)return;
 actionModalCallback=null;await callback();
});
el("action-modal")?.addEventListener("click",event=>{if(event.target===el("action-modal"))closeActionModal();});

function clearFormFeedback(){const box=el("form-feedback");box.textContent="";box.hidden=true;}
function showMessage(t,err=false){hide();message.hidden=false;message.textContent=t;message.className=err?"panel error-message":"panel";}
async function post(url,data){if(url===URLS.family)data={...data,parent_name:parentName,parent_pin:parentPin};const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});const j=await r.json();if(!r.ok||j.success===false)throw Error(j.error||"Unable to complete request.");return j;}
function showHome(){hide();home.hidden=false;el("lookup-parent-name").value=parentName;el("change-name").hidden=true;}
async function loadHome(name,pin=parentPin){
 const requestedName=name.trim();
 hide();
 loading.hidden=false;
 el("login-feedback").hidden=true;
 try{
  let r=await post(URLS.home,{parent_name:requestedName,parent_pin:pin});
  parentName=requestedName;
  parentPin=pin;
  currentParentId=Number(r.parent_access_id||r.parent_id||r.parent?.id||0)||null;
  el("change-name").hidden=false;
  if(familyInviteToken){
   const inviteToken=familyInviteToken;
   familyInviteToken=null;
   history.replaceState(null,"",location.pathname+(fixtureToken?"?fixture="+encodeURIComponent(fixtureToken):""));
   try{
    const accepted=await post(URLS.family,{action:"accept_invite",parent_name:parentName,parent_pin:parentPin,invite_token:inviteToken});
    if(accepted.accepted){
     r=await post(URLS.home,{parent_name:parentName,parent_pin:parentPin});
     showFamilyFeedback("Family sharing is now connected. You can both manage the same fixture responses.");
    }
   }catch(inviteError){
    // Invitation links are single-use. If an old link is reopened, continue with normal sign-in.
    console.info("Invitation link is no longer available; continuing to the Club Portal.");
   }
  }
  parentFixtures=Array.isArray(r.fixtures)?r.fixtures:[];
  parentAnnouncements=Array.isArray(r.announcements)?r.announcements:[];
  renderClubAnnouncements();
  savedChildren=Array.isArray(r.saved_children)?r.saved_children:[];
  activeAgeGroups=Array.isArray(r.age_groups)?r.age_groups:[];
  const approval=el("parent-approval-notice");
  const status=String(r.parent_verification_status||"pending").toLowerCase();
  const pending=status!=="verified"&&status!=="approved";
  const approvalMessage=pending?'<strong>Account pending verification</strong><span>Your account is awaiting approval by the club. You can still use the Club Portal and submit availability as normal.</span>':'<span>Account verified</span>';
  if(approval){approval.hidden=false;approval.classList.toggle("is-approved",!pending);approval.innerHTML=approvalMessage;}
  const savedGroupSelect=el("saved-child-group");
  if(savedGroupSelect)savedGroupSelect.innerHTML='<option value="">Select age group</option>'+activeAgeGroups.map(g=>'<option value="'+Number(g.id)+'">'+esc(g.display_name||g.age_group)+'</option>').join("");
  renderSavedChildren();
  window.parentCalendarEvents=Array.isArray(r.calendar_events)?r.calendar_events:[];
  if(fixtureToken&&activeFixture){
   const existing=parentFixtures.find(f=>f.fixture_token===fixtureToken||Number(f.id)===Number(activeFixture.id));
   if(existing?.submission) await editResponse(existing,existing.submission);
   else newResponse(existing||activeFixture);
  }else renderEvents();
  if(communicationId&&!fixtureToken)openCommunicationFromLink(communicationId);
  await refreshFamilyPanel();
  await refreshCalendarSubscription();
  await refreshParentPushSettings();
 }catch(e){
  hide();home.hidden=false;el("change-name").hidden=true;if(fixtureToken)fixtureBox.hidden=false;
  el("login-feedback").textContent=e.message||"Unable to sign in. Please try again.";
  el("login-feedback").hidden=false;
 }
}
function renderEvents(){
 hide();events.hidden=false;
 el("welcome-heading").textContent="Welcome back";
 const eventsList=el("events-list");if(!eventsList){showMessage("The event calendar has not loaded correctly. Please refresh the page.",true);return;}eventsList.innerHTML="";
 el("events-empty").hidden=true;
 const calendar=window.parentCalendarEvents||[];
 const fixtureById=new Map((parentFixtures||[]).map(f=>[Number(f.id),f]));
 const linkedIds=new Set(calendar.map(e=>Number(e.fixture_id||e.fixture?.id)).filter(Boolean));
 const cards=[];
 const makeCard=(e,f,fixtureOnly=false)=>{
  const type=fixtureOnly?(f.fixture_type==="away"?"Away match":"Home match"):({training:"Training",match:e.match_location==="away"?"Away match":"Home match",other:"Other event",holiday:"Holiday / break",cancelled:"Cancelled"})[e.event_type]||"Club event";
  const ageGroups=fixtureOnly?(f.age_groups||[]):(e.age_groups||[]);
  const age=ageGroups.map(g=>g.display_name||g.age_group).filter(Boolean).join(", ");
  const title=fixtureOnly?f.opposition:(e.event_type==="match"?(e.opposition||e.title):e.title);
  const eventDate=fixtureOnly?f.fixture_date:e.event_date;
  const startTime=fixtureOnly?f.kick_off_time:e.start_time;
  const endTime=fixtureOnly?"":e.end_time;
  const venue=fixtureOnly?f.venue:e.venue;
  const notes=fixtureOnly?"":e.notes;
  const eventType=fixtureOnly?"match":e.event_type;
  const canRespond=fixtureOnly?!!f.fixture_token:(e.availability_enabled!==false&&!["holiday","cancelled"].includes(e.event_type)&&!!f?.fixture_token);
  const availabilityRequired=fixtureOnly||e.availability_enabled!==false;
  const submission=f?.submission||null;
  const eventClass=eventType==="match"?(fixtureOnly?(f.fixture_type==="away"?"calendar-match-away":"calendar-match-home"):(e.match_location==="away"?"calendar-match-away":"calendar-match-home")):"calendar-"+eventType;
  const card=document.createElement("article");
  card.className="panel event-card calendar-event "+eventClass;
  card.dataset.responseState=canRespond?(submission?"responded":"needed"):"none";
  card.dataset.eventDate=String(eventDate||"");
  card.dataset.eventTime=String(startTime||"");
  card.dataset.optionKey=String(eventDate||"")+"|"+String(title||"").trim().toLowerCase();
  card.dataset.ageGroupKey=ageGroups.map(g=>String(g.id||g.age_group_id||g.display_name||g.age_group||"").trim().toLowerCase()).sort().join("|");
  const summaryLabel=eventType==="match"?(eventClass==="calendar-match-away"?"AWAY FIXTURE":"HOME FIXTURE"):type.toUpperCase();
  const status=canRespond?availabilitySummary(submission):null;
  const summaryStatus=eventType==="cancelled"?"Cancelled":(eventType==="holiday"||!availabilityRequired?"":(status?.label||"Response needed"));
  const details='<div class="parent-event-details" hidden>'+
   '<p><strong>'+date(eventDate)+'</strong></p>'+
   (startTime?'<p>'+esc(startTime.slice(0,5))+(endTime?' – '+esc(endTime.slice(0,5)):'')+'</p>':'')+
   (venue?'<p>Venue: '+esc(venue)+'</p><p><a class="maps-link" href="'+esc(mapsUrl(venue))+'" target="_blank" rel="noopener">Open in Google Maps</a></p>':'')+
   (eventType==="holiday"?"":'<p class="event-groups">Age groups: '+esc(age||"—")+'</p>')+
   (notes?'<p>'+esc(notes)+'</p>':'')+
   (canRespond&&submission?'<p class="home-response-status"><span class="response-status '+status.className+'">'+esc(status.label)+'</span></p>':'')+
   (eventType==="holiday"?"":(eventType==="cancelled"?'<p class="response-status status-pending">Cancelled</p>':
    (canRespond?'<button class="parent-event-response" type="button">'+(submission?"View / update availability":"Submit availability")+'</button>':
    ((fixtureOnly||e.availability_enabled!==false)?'<p class="event-groups">Availability link not yet available</p>':""))))+'</div>';
  card.innerHTML='<button type="button" class="parent-event-summary" aria-expanded="false"><span class="parent-event-date">'+esc(new Date(String(eventDate)+"T12:00:00").toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short"}))+'</span><span class="parent-event-heading"><span class="parent-event-kind">'+esc(summaryLabel)+'</span><strong>'+esc(title||"Club event")+'</strong><small>'+esc(age||"All age groups")+'</small></span><span class="parent-event-summary-end">'+(summaryStatus?'<span class="parent-event-mini-status '+(status?.className||"")+(eventType==="cancelled"?" status-pending":"")+'">'+esc(summaryStatus)+'</span>':"")+'<span class="parent-event-chevron" aria-hidden="true">⌄</span></span></button>'+details;
  const toggle=card.querySelector(".parent-event-summary");
  toggle.addEventListener("click",()=>{const panel=card.querySelector(".parent-event-details"),opening=panel.hidden;panel.hidden=!opening;toggle.setAttribute("aria-expanded",String(opening));card.classList.toggle("is-expanded",opening);});
  if(canRespond)card.querySelector(".parent-event-response")?.addEventListener("click",()=>submission?editResponse(f,submission):newResponse(f));
  cards.push(card);
 };
 calendar.forEach(e=>{
  const linkedFixture=e.fixture||fixtureById.get(Number(e.fixture_id))||null;
  const fixtureToken=e.fixture_token||linkedFixture?.fixture_token||null;
  const f=linkedFixture?{...linkedFixture,fixture_token:fixtureToken}:(fixtureToken?{
   id:Number(e.fixture_id||0),fixture_token:fixtureToken,opposition:e.opposition||e.title,
   fixture_date:e.event_date,fixture_type:e.match_location==="away"?"away":"home",
   kick_off_time:e.start_time,venue:e.venue,age_groups:e.age_groups||[],submission:null
  }:null);
  makeCard(e,f,false);
 });
 (parentFixtures||[]).filter(f=>!linkedIds.has(Number(f.id))).forEach(f=>makeCard(null,f,true));
 const optionGroups=new Map();
 cards.forEach(card=>{if(!card.dataset.optionKey)return;const group=optionGroups.get(card.dataset.optionKey)||[];group.push(card);optionGroups.set(card.dataset.optionKey,group);});
 optionGroups.forEach(group=>{const ageSets=new Set(group.map(card=>card.dataset.ageGroupKey));if(group.length>1&&ageSets.size>1)group.forEach(card=>{const ageLine=card.querySelector(".parent-event-details .event-groups");if(ageLine)ageLine.classList.add("event-groups-different");});});
 cards.sort((a,b)=>Date.parse(a.dataset.eventDate+"T12:00:00")-Date.parse(b.dataset.eventDate+"T12:00:00")||String(a.dataset.eventTime).localeCompare(String(b.dataset.eventTime)));
 const months=new Map();
 cards.forEach(card=>{const key=String(card.dataset.eventDate||"").slice(0,7);if(!months.has(key))months.set(key,[]);months.get(key).push(card);});
 const todayKey=new Date().toISOString().slice(0,10);
 let openedNearestMonth=false;
 months.forEach((items,key)=>{
  const [year,month]=key.split("-").map(Number);
  const label=new Date(year,month-1,1).toLocaleDateString("en-GB",{month:"long",year:"numeric"});
  const section=document.createElement("section");section.className="parent-event-month";
  section.dataset.monthSection=key;
  const isNearest=!openedNearestMonth&&items.some(card=>card.dataset.eventDate>=todayKey);
  if(isNearest)openedNearestMonth=true;
  section.classList.toggle("is-open",isNearest);
  section.innerHTML='<button type="button" class="parent-event-month-heading" aria-expanded="'+(isNearest?'true':'false')+'"><strong>'+esc(label)+'</strong><span>'+items.length+' '+(items.length===1?"event":"events")+'</span><span class="parent-month-chevron" aria-hidden="true">⌄</span></button><div class="parent-event-month-list" '+(isNearest?'':'hidden')+'></div>';
  const heading=section.querySelector(".parent-event-month-heading");
  const list=section.querySelector(".parent-event-month-list");
  heading.addEventListener("click",()=>{const opening=list.hidden;list.hidden=!opening;section.classList.toggle("is-open",opening);heading.setAttribute("aria-expanded",String(opening));});
  items.forEach(card=>list.appendChild(card));
  eventsList.appendChild(section);
 });
 parentHomeCards=cards;
 const preview=el("home-next-event");
 if(preview){
  preview.innerHTML="";
  const upcomingCards=cards.filter(card=>card.dataset.eventDate>=todayKey).slice(0,2);
  if(upcomingCards.length){
   preview.classList.add("home-next-event-list");
   upcomingCards.forEach(original=>{
    const next=original.cloneNode(true);
    const details=next.querySelector(".parent-event-details");if(details)details.hidden=false;
    next.classList.add("is-expanded");
    next.querySelector(".parent-event-summary")?.remove();
    const originalButton=original.querySelector(".parent-event-response");
    const previewButton=next.querySelector(".parent-event-response");
    if(previewButton&&originalButton)previewButton.addEventListener("click",()=>originalButton.click());
    preview.appendChild(next);
   });
  }else{
   preview.classList.remove("home-next-event-list");
   preview.innerHTML='<div class="empty-next-up">No upcoming events just yet. Check back soon!</div>';
  }
 }
 applyEventFilter();
 setParentTab("home");
}

function communicationDate(value){
 if(!value)return "";
 const d=new Date(value);
 return Number.isNaN(d.getTime())?"":d.toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"});
}
function getCurrentParentAnnouncements(){
 const now=Date.now();
 return parentAnnouncements
  .filter(item=>item.status==="published"&&(!item.published_at||new Date(item.published_at).getTime()<=now)&&item.expires_at&&new Date(item.expires_at).getTime()>now)
  .sort((a,b)=>new Date(b.published_at||0)-new Date(a.published_at||0))
  .slice(0,2);
}
function updateCommunicationUnreadCount(){
 const active=getCurrentParentAnnouncements();
 const count=active.filter(item=>!item.read_at).length;
 const badge=el("communication-unread-count");
 if(!badge)return;
 badge.hidden=count===0;
 badge.textContent=count>99?"99+":String(count);
}
function communicationCard(item,isPrevious=false){
 const article=document.createElement("article");
 article.className="communication-card"+(item.priority==="important"?" is-important":"")+(item.pinned?" is-pinned":"");
 article.dataset.announcementId=String(item.id);
 const newBadge=item.read_at?"":'<span class="communication-new">NEW</span>';
 const priorityBadge=item.priority==="important"?'<span class="communication-important">IMPORTANT</span>':"";
 const pinnedBadge=item.pinned?'<span class="communication-pinned">PINNED</span>':"";
 const files=Array.isArray(item.attachments)?item.attachments:[];
 const attachments=files.length?'<div class="communication-attachments">'+files.map(file=>{
  if(String(file.content_type||"").startsWith("image/")){
   return '<a href="'+esc(file.url)+'" target="_blank" rel="noopener noreferrer" aria-label="Open announcement image"><img src="'+esc(file.url)+'" alt="Announcement attachment"></a>';
  }
  return '<a class="communication-pdf" href="'+esc(file.url)+'" target="_blank" rel="noopener noreferrer"><span aria-hidden="true">PDF</span><strong>Open PDF attachment</strong><small>View document</small></a>';
 }).join("")+'</div>':"";
 const message=item.body&&String(item.body).trim()?'<p class="communication-message">'+esc(item.body)+'</p>':"";
 const state=isPrevious||(item.expires_at&&new Date(item.expires_at).getTime()<=Date.now())?"Previous announcement":"Club announcement";
 article.innerHTML='<button type="button" class="communication-summary" aria-expanded="false"><span class="communication-summary-copy"><span class="communication-meta">'+esc(state)+' · '+esc(communicationDate(item.published_at))+'</span><strong>'+esc(item.title)+'</strong><span class="communication-flags">'+newBadge+priorityBadge+pinnedBadge+'</span></span><span class="communication-chevron" aria-hidden="true">⌄</span></button><div class="communication-details" hidden>'+attachments+message+'</div>';
 const button=article.querySelector(".communication-summary");
 button.addEventListener("click",async()=>{
  const details=article.querySelector(".communication-details");
  const opening=details.hidden;
  details.hidden=!opening;
  button.setAttribute("aria-expanded",String(opening));
  article.classList.toggle("is-open",opening);
  if(opening&&!item.read_at)await markClubAnnouncementRead(item.id,article);
 });
 return article;
}
function renderClubAnnouncements(){
 const homeHost=el("home-announcements-list"),allHost=el("communications-announcements-list");
 if(!homeHost||!allHost)return;
 const current=getCurrentParentAnnouncements();
 const currentIds=new Set(current.map(item=>String(item.id)));
 const previous=parentAnnouncements.filter(item=>item.status==="published"&&(!item.published_at||new Date(item.published_at).getTime()<=Date.now())&&!currentIds.has(String(item.id)));
 const sorted=items=>[...items].sort((a,b)=>new Date(b.published_at||0)-new Date(a.published_at||0));
 homeHost.innerHTML="";
 const homeItems=sorted(current);
 if(homeItems.length)homeItems.forEach(item=>homeHost.appendChild(communicationCard(item)));
 else homeHost.innerHTML='<div class="communication-empty">There are no new club announcements at the moment.</div>';
 allHost.innerHTML="";
 const makeSection=(title,items,open,className)=>{
  const section=document.createElement("details");
  section.className="communication-section "+className;
  section.open=open;
  const heading=document.createElement("summary");
  heading.className="communication-section-heading";
  const label=document.createElement("strong");label.textContent=title;
  const count=document.createElement("span");count.textContent=String(items.length);
  const chevron=document.createElement("span");chevron.className="communication-section-chevron";chevron.setAttribute("aria-hidden","true");chevron.textContent="⌄";
  heading.append(label,count,chevron);
  const list=document.createElement("div");list.className="communication-section-list";
  if(items.length)sorted(items).forEach(item=>list.appendChild(communicationCard(item,title==="Previous announcements")));
  else{const empty=document.createElement("div");empty.className="communication-empty";empty.textContent=title==="Current announcements"?"There are no current club announcements.":"There are no previous club announcements.";list.appendChild(empty);}
  section.append(heading,list);
  return section;
 };
 allHost.appendChild(makeSection("Current announcements",current,true,"is-current"));
 allHost.appendChild(makeSection("Previous announcements",previous,false,"is-previous"));
 updateCommunicationUnreadCount();
}
async function markClubAnnouncementRead(id,article){
 try{
  await post(URLS.home,{parent_name:parentName,parent_pin:parentPin,action:"mark_announcement_read",announcement_id:id});
  const item=parentAnnouncements.find(x=>String(x.id)===String(id));
  if(item)item.read_at=new Date().toISOString();
  article?.querySelector(".communication-new")?.remove();
  updateCommunicationUnreadCount();
 }catch(error){console.warn("Announcement read state could not be saved:",error);}
}
function openCommunicationFromLink(id){
 setParentTab("communications");
 const host=el("communications-announcements-list");
 const card=Array.from(host?.querySelectorAll("[data-announcement-id]")||[]).find(node=>node.dataset.announcementId===String(id));
 if(!card)return;
 const section=card.closest(".communication-section");
 if(section)section.open=true;
 const summary=card.querySelector(".communication-summary");
 if(summary&&summary.getAttribute("aria-expanded")!=="true")summary.click();
 setTimeout(()=>card.scrollIntoView({behavior:"smooth",block:"center"}),80);
}
function setParentTab(tab){
 const allowed=["home","communications","fixtures","account"];if(!allowed.includes(tab))tab="home";activeParentTab=tab;
 allowed.forEach(name=>{const view=el("parent-view-"+name);if(view)view.hidden=name!==tab;});
 document.querySelectorAll("[data-parent-tab]").forEach(button=>{const active=button.dataset.parentTab===tab;button.classList.toggle("active",active);if(active)button.setAttribute("aria-current","page");else button.removeAttribute("aria-current");});
}
document.querySelectorAll("[data-parent-tab]").forEach(button=>button.addEventListener("click",()=>setParentTab(button.dataset.parentTab)));
document.querySelectorAll("[data-go-tab]").forEach(button=>button.addEventListener("click",()=>setParentTab(button.dataset.goTab)));
const shareAccessToggle=el("share-access-toggle");
shareAccessToggle?.addEventListener("click",()=>{const panel=el("family-panel");const opening=panel.hidden;panel.hidden=!opening;shareAccessToggle.setAttribute("aria-expanded",String(opening));shareAccessToggle.querySelector("span").textContent=opening?"−":"＋";if(opening)panel.scrollIntoView({behavior:"smooth",block:"nearest"});});
function renderSavedChildren(){
 const host=el("saved-children-list");if(!host)return;
 if(!savedChildren.length){host.innerHTML='<p class="saved-children-empty">No children added yet. Add a child to make future availability responses quicker.</p>';return;}
 host.innerHTML=savedChildren.map(child=>{
  const group=activeAgeGroups.find(g=>Number(g.id)===Number(child.age_group_id));
  const label=group?.display_name||group?.age_group||"Age group";
  const hasOwner=child.owner_parent_id!==null&&child.owner_parent_id!==undefined;const owned=hasOwner&&currentParentId!==null&&Number(child.owner_parent_id)===Number(currentParentId);const ownershipUnknown=!hasOwner;
  return '<div class="saved-child-row"><div class="saved-child-details"><strong>'+esc(child.child_name)+'</strong><span>'+esc(label)+(child.school_year?' · School year '+esc(child.school_year):'')+'</span></div><span class="saved-child-source">'+(owned?'Added by you':ownershipUnknown?'Ownership not recorded':'Shared with you')+'</span>'+(owned?'<button type="button" class="family-small-button secondary-button" data-edit-saved-child="'+Number(child.id)+'">Edit</button><button type="button" class="family-small-button red-button" data-delete-saved-child="'+Number(child.id)+'">Permanently Remove</button>':'')+'</div>';
 }).join("");
 host.querySelectorAll("[data-edit-saved-child]").forEach(button=>button.addEventListener("click",()=>openSavedChildEditor(Number(button.dataset.editSavedChild))));
 host.querySelectorAll("[data-delete-saved-child]").forEach(button=>button.addEventListener("click",()=>deleteSavedChild(Number(button.dataset.deleteSavedChild),button)));
}
async function deleteSavedChild(childId,button){
 const child=savedChildren.find(item=>Number(item.id)===childId);
 if(!child||Number(child.owner_parent_id)!==Number(currentParentId))return;
 showActionModal({
  eyebrow:"CHILD MANAGEMENT",title:"Permanently remove child",
  message:"Remove "+child.child_name+" from your saved children? Their name will be anonymised in historical fixture responses. Recorded availability will remain. This cannot be undone.",
  confirmLabel:"Permanently remove",danger:true,
  onConfirm:async()=>{
   const original=button.textContent;button.disabled=true;button.textContent="Removing…";
   try{await post(URLS.family,{action:"delete_child",child_id:childId});await refreshSavedChildren();closeActionModal();showSavedChildFeedback("Child permanently removed. Historical responses have been retained with the name anonymised.");}
   catch(error){closeActionModal();showSavedChildFeedback(error.message||"Unable to remove child.");button.disabled=false;button.textContent=original;}
  }
 });
}
function openSavedChildEditor(childId){
 const child=savedChildren.find(item=>Number(item.id)===childId);if(!child)return;
 const row=el("saved-children-list").querySelector('[data-edit-saved-child="'+childId+'"]')?.closest(".saved-child-row");if(!row)return;
 const groupOptions=activeAgeGroups.map(g=>'<option value="'+Number(g.id)+'" '+(Number(g.id)===Number(child.age_group_id)?"selected":"")+'>'+esc(g.display_name||g.age_group)+'</option>').join("");
 row.insertAdjacentHTML("beforeend",'<div class="saved-child-editor"><label>Child name<input class="edit-child-name" maxlength="100" value="'+esc(child.child_name)+'"></label><label>Age group<select class="edit-child-group">'+groupOptions+'</select></label><label>School year (optional)<input class="edit-child-year" type="number" min="1" max="13" step="1" value="'+esc(String(child.school_year||"").match(/[0-9]+/)?.[0]||"")+'"></label><div class="saved-child-form-actions"><button type="button" class="save-child-edit">Save changes</button><button type="button" class="secondary-button cancel-child-edit">Cancel</button></div></div>');
 const editor=row.querySelector(".saved-child-editor"),editButton=row.querySelector("[data-edit-saved-child]");
 editButton.hidden=true;
 editor.querySelector(".cancel-child-edit").addEventListener("click",()=>{editor.remove();editButton.hidden=false;});
 editor.querySelector(".save-child-edit").addEventListener("click",async()=>{
  const save=editor.querySelector(".save-child-edit");save.disabled=true;save.textContent="Saving…";
  const childName=editor.querySelector(".edit-child-name").value.trim(),ageGroupId=Number(editor.querySelector(".edit-child-group").value),schoolYear=editor.querySelector(".edit-child-year").value.trim();
  if(!childName||!ageGroupId||(schoolYear!==""&&!/^(1[0-3]|[1-9])$/.test(schoolYear))){showSavedChildFeedback("Enter a name, age group and valid school year.");save.disabled=false;save.textContent="Save changes";return;}
  try{await post(URLS.family,{action:"update_child",child_id:childId,child_name:childName,age_group_id:ageGroupId,school_year:schoolYear});await refreshSavedChildren();showSavedChildFeedback("Child details updated.");}
  catch(error){showSavedChildFeedback(error.message||"Unable to update child details.");save.disabled=false;save.textContent="Save changes";}
 });
}
function showSavedChildFeedback(message){const feedback=el("saved-child-feedback");if(feedback){feedback.textContent=message;feedback.hidden=false;}}
async function refreshSavedChildren(){
 const refreshed=await post(URLS.home,{parent_name:parentName,parent_pin:parentPin,refresh:true});
 savedChildren=Array.isArray(refreshed.saved_children)?refreshed.saved_children:[];
 activeAgeGroups=Array.isArray(refreshed.age_groups)?refreshed.age_groups:activeAgeGroups;
 renderSavedChildren();renderSavedChildAvailability();
}
async function addSavedChild(){
 const name=el("saved-child-name")?.value.trim()||"",group=Number(el("saved-child-group")?.value),year=el("saved-child-year")?.value.trim()||"",feedback=el("saved-child-feedback");
 if(!name||!group||(year!==""&&!/^(1[0-3]|[1-9])$/.test(year))){showSavedChildFeedback("Enter the child's name, age group and a valid school year.");return;}
 const button=el("saved-child-save");button.disabled=true;button.textContent="Saving…";
 try{await post(URLS.family,{action:"add_child",child_name:name,age_group_id:group,school_year:year});el("saved-child-name").value="";el("saved-child-year").value="";el("saved-child-group").value="";el("saved-child-add-form").hidden=true;el("saved-child-add-toggle").hidden=false;await refreshSavedChildren();showSavedChildFeedback("Child added.");}
 catch(error){showSavedChildFeedback(error.message||"Unable to save child.");}
 finally{button.disabled=false;button.textContent="Save child";}
}
async function submitSavedChildChoice(child,availability,button,rememberChild=false){
 const row=button.closest(".saved-child-choice")||button.closest(".child-card");
 const buttons=[...row.querySelectorAll("button")],original=button.textContent;
 buttons.forEach(item=>item.disabled=true);button.textContent="Submitting…";
 const payload={child_name:child.child_name.trim(),age_group_id:Number(child.age_group_id),school_year:child.school_year?String(child.school_year):null,saved_child_id:child.saved_child_id!==undefined&&child.saved_child_id!==null?Number(child.saved_child_id):(child.is_saved_child&&child.id!==undefined&&child.id!==null?Number(child.id):null),availability};
 let editToken=activeSubmission?.edit_token||activeFixture?.submission?.edit_token||null,lockToken=null,ownsLock=false;
 try{
  if(!editToken){
   if(mode!=="new")throw Error("Please reopen this fixture before adding another child.");
   const result=await post(URLS.submit,{fixture_token:fixtureToken,parent_name:parentName,parent_pin:parentPin,children:[payload]});
   editToken=result.edit_token;
   if(!editToken)throw Error("Your response was saved, but its edit link could not be prepared. Please reopen the fixture from your event list.");
   activeSubmission={edit_token:editToken,match_availability:[payload]};
   activeFixture.submission={...(activeFixture.submission||{}),edit_token:editToken};
  }else{
   if(mode==="edit"&&activeLockToken&&!editLockLost){stopLockHeartbeat();lockToken=activeLockToken;activeLockToken=null;}
   else{lockToken=makeLockToken();await post(URLS.manage,{action:"lock",edit_token:editToken,lock_token:lockToken});ownsLock=true;}
   const latest=await post(URLS.manage,{action:"load",edit_token:editToken});
   if(!latest.submission?.can_edit)throw Error("This fixture is no longer open for changes.");
   const existing=latest.submission.children||[];
   const existingIndex=existing.findIndex(item=>String(item.child_name).trim().toLowerCase()===payload.child_name.toLowerCase()&&Number(item.age_group_id)===payload.age_group_id);
   const updated=existing.map((item,index)=>({
    id:Number(item.id),
    availability:index===existingIndex?availability:item.availability,
    ...(index===existingIndex&&child.saved_child_id!==undefined&&child.saved_child_id!==null?{saved_child_id:Number(child.saved_child_id)}:{})
   }));
   if(existingIndex<0)updated.push(payload);
   await post(URLS.manage,{action:"update",edit_token:editToken,lock_token:lockToken,children:updated});
   activeSubmission={...activeSubmission,edit_token:editToken,match_availability:existingIndex<0?[...existing,payload]:existing.map((item,index)=>index===existingIndex?{...item,availability}:item)};
   if(mode==="edit"){const nextLock=makeLockToken();await post(URLS.manage,{action:"lock",edit_token:editToken,lock_token:nextLock});activeLockToken=nextLock;editLockLost=false;startLockHeartbeat();}
  }
  row.classList.add("is-added");
  const responseLabel={available:"Available",unavailable:"Unavailable",unsure:"Unsure"}[availability];
  row.querySelectorAll("[data-availability],[data-manual-availability]").forEach(choice=>choice.classList.toggle("is-selected",(choice.dataset.availability||choice.dataset.manualAvailability)===availability));
  const currentLine=row.querySelector(".saved-child-current");
  if(currentLine){currentLine.className="saved-child-current status-"+availability;currentLine.textContent="Response: "+responseLabel;}
  else{
   const status=row.querySelector(".saved-child-added")||document.createElement("span");
   status.className="saved-child-added status-"+availability;status.textContent=responseLabel;
   if(!status.parentNode)row.querySelector(".saved-child-choice-actions").appendChild(status);
  }
  if(rememberChild){
   let savedChild=savedChildren.find(item=>String(item.child_name).trim().toLowerCase()===payload.child_name.toLowerCase()&&Number(item.age_group_id)===payload.age_group_id&&String(item.school_year||"")===String(payload.school_year||""));
   try{
    if(!savedChild){
     const savedResult=await post(URLS.family,{action:"add_child",child_name:payload.child_name,age_group_id:payload.age_group_id,school_year:payload.school_year||""});
     savedChild=savedResult.saved_child;
    }
    const savedChildId=Number(savedChild?.id);
    if(!Number.isInteger(savedChildId)||savedChildId<1)throw Error("The saved child ID was not returned.");
    await refreshSavedChildren();

    // The initial availability is submitted before the optional remember action.
    // Link that exact historical row to the newly-created saved child under the
    // normal edit lock so later removal can anonymise it reliably.
    let linkLock=activeLockToken,linkLockOwned=false;
    if(linkLock){stopLockHeartbeat();activeLockToken=null;}
    else{linkLock=makeLockToken();await post(URLS.manage,{action:"lock",edit_token:editToken,lock_token:linkLock});linkLockOwned=true;}
    let linked=false;
    try{
     const latest=await post(URLS.manage,{action:"load",edit_token:editToken});
     if(!latest.submission?.can_edit)throw Error("The response is no longer open for linking the saved child.");
     const target=(latest.submission.children||[]).find(item=>
      String(item.child_name).trim().toLowerCase()===payload.child_name.toLowerCase()&&
      Number(item.age_group_id)===payload.age_group_id&&
      String(item.school_year||"")===String(payload.school_year||""));
     if(!target)throw Error("The submitted child row could not be located.");
     const updated=(latest.submission.children||[]).map(item=>({
      id:Number(item.id),
      availability:item.availability,
      ...(Number(item.id)===Number(target.id)?{saved_child_id:savedChildId}:{})
     }));
     await post(URLS.manage,{action:"update",edit_token:editToken,lock_token:linkLock,children:updated});
     linked=true;
     activeSubmission={...activeSubmission,edit_token:editToken,match_availability:(activeSubmission?.match_availability||[]).map(item=>
      String(item.child_name).trim().toLowerCase()===payload.child_name.toLowerCase()&&Number(item.age_group_id)===payload.age_group_id
       ?{...item,saved_child_id:savedChildId}:item)};
    }finally{
     if(mode==="edit"){
      try{const nextLock=makeLockToken();await post(URLS.manage,{action:"lock",edit_token:editToken,lock_token:nextLock});activeLockToken=nextLock;editLockLost=false;startLockHeartbeat();}
      catch(lockError){editLockLost=true;}
     }else if(linkLockOwned&&!linked){
      try{await post(URLS.manage,{action:"unlock",edit_token:editToken,lock_token:linkLock});}catch(unlockError){}
     }
    }
    showFormFeedback("Availability saved and child remembered in Account > Manage children.","success");
   }catch(saveError){
    showFormFeedback("Availability was saved, but the saved-child link could not be completed. Please reopen the response and try again.");
   }
  }else{
   clearFormFeedback();
  }
 }catch(error){if(mode==="edit"&&!activeLockToken){try{const retryLock=makeLockToken();await post(URLS.manage,{action:"lock",edit_token:editToken,lock_token:retryLock});activeLockToken=retryLock;editLockLost=false;startLockHeartbeat();}catch(lockError){editLockLost=true;}}showFormFeedback(error.message||"Unable to record availability. Please try again.");}
 finally{buttons.forEach(item=>item.disabled=false);button.textContent=original;if(ownsLock&&lockToken&&editToken){try{await post(URLS.manage,{action:"unlock",edit_token:editToken,lock_token:lockToken});}catch(error){/* The atomic update consumes the lock on success. */}}}
}
function renderSavedChildAvailability(){
 const host=el("saved-child-availability"),options=el("saved-child-options");if(!host||!options)return;
 const eligible=savedChildren.filter(child=>(groups||[]).some(group=>Number(group.id)===Number(child.age_group_id)));
 if(!["new","edit"].includes(mode)||!eligible.length){host.hidden=true;return;}
 host.hidden=false;
 const existing=activeSubmission?.match_availability||[];
 const remaining=eligible.filter(child=>!existing.some(item=>String(item.child_name).trim().toLowerCase()===String(child.child_name).trim().toLowerCase()&&Number(item.age_group_id)===Number(child.age_group_id)));
 if(!remaining.length){host.hidden=true;options.innerHTML="";return;}
 options.innerHTML=remaining.map(child=>{
  const key=String(child.child_name).trim().toLowerCase()+"|"+Number(child.age_group_id);
  const current=existing.find(item=>String(item.child_name).trim().toLowerCase()+"|"+Number(item.age_group_id)===key);
  return '<div class="saved-child-choice '+(current?'is-added':'')+'"><div class="saved-child-choice-name">'+esc(child.child_name)+' <span>'+esc((groups.find(g=>Number(g.id)===Number(child.age_group_id))||{}).display_name||"")+'</span></div><div class="saved-child-choice-actions">'+['available','unavailable','unsure'].map(value=>'<button type="button" class="availability-choice availability-'+value+'" data-saved-child="'+Number(child.id)+'" data-availability="'+value+'">'+({available:"Available",unavailable:"Unavailable",unsure:"Unsure"}[value])+'</button>').join("")+(current?'<span class="saved-child-added">Current: '+esc(current.availability)+'</span>':'')+'</div></div>';
 }).join("");
 options.querySelectorAll("[data-saved-child][data-availability]").forEach(button=>button.addEventListener("click",()=>{
  const child=savedChildren.find(item=>Number(item.id)===Number(button.dataset.savedChild));if(child)submitSavedChildChoice(child,button.dataset.availability,button);
 }));
}
function showFamilyFeedback(text,error=false){const box=el("family-feedback");if(!box)return;box.textContent=text;box.hidden=false;box.classList.toggle("error-message",error);}
function formatFamilyExpiry(value){return new Date(value).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});}
async function refreshFamilyPanel(){
 const panel=el("family-panel");if(!panel||!parentName||!parentPin)return;
 try{
  const r=await post(URLS.family,{action:"status"});
  const members=el("family-members"),invites=el("family-invitations"),leave=el("family-leave-button"),invite=el("family-invite-button");
  if(!members||!invites||!leave||!invite)return;
  if(!r.family){
   members.innerHTML='<p>No other family members are linked yet. Create an invitation to share your fixture list and responses.</p>';
   invites.innerHTML="";leave.hidden=true;invite.textContent="Invite someone";
  }else{
   members.innerHTML=(r.members||[]).map(m=>'<div class="family-member"><div><span class="family-member-name">'+esc(m.parent_name)+'</span>'+(m.is_you?'<span class="family-member-you">(you)</span>':'')+'</div></div>').join("");
   invites.innerHTML=(r.invitations||[]).map(i=>'<div class="family-invitation"><span>Invitation awaiting acceptance · expires '+esc(formatFamilyExpiry(i.expires_at))+'</span><button type="button" class="secondary-button family-small-button" data-revoke-invite="'+Number(i.id)+'">Cancel invitation</button></div>').join("");
   leave.hidden=(r.members||[]).length<2;invite.textContent="Invite someone";
  }
  const feedback=el("family-feedback");if(feedback?.classList.contains("error-message")){feedback.textContent="";feedback.hidden=true;feedback.classList.remove("error-message");}
  invites.querySelectorAll("[data-revoke-invite]").forEach(b=>b.addEventListener("click",async()=>{try{await post(URLS.family,{action:"revoke_invite",parent_name:parentName,parent_pin:parentPin,invitation_id:Number(b.dataset.revokeInvite)});await refreshFamilyPanel();showFamilyFeedback("Invitation cancelled.");}catch(e){showFamilyFeedback(e.message,true);}}));
 }catch(e){showFamilyFeedback(e.message||"Unable to load family sharing.",true);}
}
el("delete-parent-account-button")?.addEventListener("click",()=>{
 const button=el("delete-parent-account-button"),feedback=el("delete-parent-account-feedback");
 showActionModal({
  eyebrow:"ACCOUNT CONTROL",title:"Delete account",
  message:"This permanently closes your account and removes your family access and the saved children you added. Another family member's account and the children they added remain. Historical availability is retained with identifying details anonymised.",
  confirmLabel:"Delete my account",danger:true,requireText:"DELETE",
  inputLabel:'Type DELETE to confirm',
  onConfirm:async()=>{
   button.disabled=true;button.textContent="Deleting account…";
   try{
    await post(URLS.family,{action:"delete_account",confirm_delete:true});
    parentName="";parentPin="";currentParentId=null;savedChildren=[];parentFixtures=[];
    el("action-modal-eyebrow").textContent="ACCOUNT CLOSED";
    el("action-modal-title").textContent="Your account has been deleted";
    el("action-modal-message").textContent="Your account has been permanently deleted. You can now close this page.";
    el("action-modal-confirm").textContent="Close";
    el("action-modal-cancel").hidden=true;
    el("action-modal-input-wrap").hidden=true;
    actionModalCallback=()=>window.location.replace(location.pathname);
   }catch(error){
    closeActionModal();
    feedback.textContent=error.message||"Unable to delete your account.";feedback.hidden=false;feedback.classList.add("error-message");
    button.disabled=false;button.textContent="Delete account";
   }
  }
 });
});
el("family-invite-button")?.addEventListener("click",async()=>{
 const b=el("family-invite-button");b.disabled=true;b.textContent="Creating invitation…";
 try{
  const r=await post(URLS.family,{action:"create_invite"});
  const box=el("family-invite-result");if(!box)throw Error("Share Access panel is unavailable. Please refresh the page.");box.hidden=false;box.innerHTML='<strong>Invitation ready</strong><p>Share this one-time link. It expires in 24 hours and can only be used once.</p><input id="family-invite-link" readonly value="'+esc(r.invite_url)+'"><button type="button" id="family-copy-invite">Copy invitation link</button>';
  el("family-copy-invite").addEventListener("click",async()=>{try{await navigator.clipboard.writeText(r.invite_url);showFamilyFeedback("Invitation link copied. You can now share it by WhatsApp.");}catch(e){el("family-invite-link").select();showFamilyFeedback("Select and copy the invitation link above.");}});
  await refreshFamilyPanel();
 }catch(e){showFamilyFeedback(e.message||"Unable to create invitation.",true);}
 finally{b.disabled=false;b.textContent="Invite someone";}
});
el("family-leave-button")?.addEventListener("click",async()=>{
 if(!confirm("Leave family sharing? You will no longer see the other family member's shared responses."))return;
 try{await post(URLS.family,{action:"unlink"});el("family-invite-result").hidden=true;await refreshFamilyPanel();showFamilyFeedback("You have left family sharing.");}
 catch(e){showFamilyFeedback(e.message||"Unable to leave family sharing.",true);}
});
function applyEventFilter(){
 let shown=0;
 parentHomeCards.forEach(card=>{const visible=activeEventFilter==="all"||(activeEventFilter==="needed"&&card.dataset.responseState==="needed")||(activeEventFilter==="responded"&&card.dataset.responseState==="responded");card.hidden=!visible;if(visible)shown++;});
 document.querySelectorAll("[data-event-filter]").forEach(button=>{const active=button.dataset.eventFilter===activeEventFilter;button.classList.toggle("active",active);button.setAttribute("aria-pressed",String(active));});
 document.querySelectorAll("#events-list .parent-event-month").forEach(section=>{
  const visibleCards=[...section.querySelectorAll(".event-card")].filter(card=>!card.hidden);
  section.hidden=visibleCards.length===0;
  const count=section.querySelector(".parent-event-month-heading span");
  if(count)count.textContent=visibleCards.length+" "+(visibleCards.length===1?"event":"events");
 });
 el("event-count").textContent=shown+" event"+(shown===1?"":"s")+" shown";
 const empty=el("events-empty");empty.hidden=shown!==0;empty.textContent=parentHomeCards.length?"There are no events in this filter.":"No upcoming fixtures or events are currently available. If you expected to see some, please contact your age-group coach.";
}
document.querySelectorAll("[data-event-filter]").forEach(button=>button.addEventListener("click",()=>{activeEventFilter=button.dataset.eventFilter;applyEventFilter();}));
el("parent-lookup-form").addEventListener("submit",async e=>{e.preventDefault();const b=el("lookup-button");b.disabled=true;b.textContent="Checking...";await loadHome(el("lookup-parent-name").value,el("lookup-parent-pin").value);b.disabled=false;b.textContent="Continue";});
el("change-name").addEventListener("click",()=>{parentName="";parentPin="";parentFixtures=[];window.parentCalendarEvents=[];el("change-name").hidden=true;el("lookup-parent-name").value="";el("lookup-parent-pin").value="";showHome();});
function showFixture(data){const f=data.fixture;el("opposition").textContent=f.opposition;let d='<p><strong>'+date(f.fixture_date)+'</strong></p><p>'+(f.fixture_type==="home"?"Home fixture":"Away fixture")+'</p>';if(f.kick_off_time)d+='<p>Kick-off: '+esc(f.kick_off_time.slice(0,5))+'</p>';if(f.venue)d+='<p>Venue: '+esc(f.venue)+'</p>';const address=f.venue_address||f.venue;if(f.venue_address)d+='<p>'+esc(f.venue_address)+'</p>';if(address)d+='<p><a class="maps-link" href="'+esc(mapsUrl(address))+'" target="_blank" rel="noopener">Open in Google Maps</a></p>';if(f.response_deadline)d+='<p>Responses requested by: '+date(f.response_deadline)+'</p>';el("fixture-details").innerHTML=d;fixtureBox.hidden=false;formBox.hidden=false;}
function addChild(child=null){
 const cards=childrenBox.querySelectorAll(".child-card");if(cards.length>=20){showFormFeedback("You can add a maximum of 20 children to one response.");return;}
 clearFormFeedback();
 const opts=groups.map(g=>'<option value="'+Number(g.id)+'" '+(child&&Number(child.age_group_id)===Number(g.id)?"selected":"")+'>'+esc(g.display_name||g.age_group)+'</option>').join("");
 const card=document.createElement("div");card.className="child-card";card.dataset.id=mode==="edit"?(child?.id||""):"";card.dataset.savedChildId=child?.saved_child_id||"";
 const locked=mode==="edit"&&!!child?.id,schoolYear=String(child?.school_year||"").match(/[0-9]+/)?.[0]||"",current=String(child?.availability||"").toLowerCase();
 const label={available:"Available",unavailable:"Unavailable",unsure:"Unsure"}[current]||"";
 card.innerHTML='<div class="child-card-heading"><h3>'+(locked?esc(child?.child_name||"Child"):'Add a child')+'</h3>'+(locked?'':'<button type="button" class="remove-child" aria-label="Remove this child">Remove</button>')+'</div><div class="form-group"><label>Child&#39;s full name</label><input class="child-name" maxlength="100" required value="'+esc(child?.child_name||"")+'" '+(locked?'readonly':'')+'></div><div class="form-group"><label>Age group</label><select class="child-group" required '+(locked?'disabled':'')+'><option value="">Select age group</option>'+opts+'</select></div><div class="form-group"><label>School year (optional)</label><input class="child-year" type="number" inputmode="numeric" min="1" max="13" step="1" placeholder="Optional" value="'+esc(schoolYear)+'" '+(locked?'readonly':'')+'></div>'+(!locked?'<label class="remember-child-option"><input type="checkbox" class="remember-child-checkbox"> Remember this child in Account &gt; Manage children</label>':'')+(label?'':'<p class="saved-child-prompt">Choose availability to '+(locked?'update':'submit')+' this child</p>')+'<div class="saved-child-choice-actions">'+['available','unavailable','unsure'].map(value=>'<button type="button" class="availability-choice availability-'+value+(current===value?' is-selected':'')+'" data-manual-availability="'+value+'">'+({available:"Available",unavailable:"Unavailable",unsure:"Unsure"}[value])+'</button>').join("")+'</div>';
 const rm=card.querySelector(".remove-child");if(rm)rm.onclick=()=>card.remove();
 card.querySelectorAll("[data-manual-availability]").forEach(button=>button.addEventListener("click",()=>{
  const name=card.querySelector(".child-name").value.trim(),groupId=Number(card.querySelector(".child-group").value),year=card.querySelector(".child-year").value.trim();
  if(!name||!groupId||(year!==""&&!/^(1[0-3]|[1-9])$/.test(year))){showFormFeedback("Enter the child's name, age group and a valid school year.");return;}
  submitSavedChildChoice({id:locked?Number(card.dataset.id):undefined,saved_child_id:card.dataset.savedChildId?Number(card.dataset.savedChildId):null,child_name:name,age_group_id:groupId,school_year:year||null},button.dataset.manualAvailability,button,!!card.querySelector(".remember-child-checkbox")?.checked);
 }));
 childrenBox.appendChild(card);
}
function newResponse(f){clearFormFeedback();el("submit-button").disabled=false;mode="new";activeFixture=f;activeSubmission=null;fixtureToken=f.fixture_token;groups=f.age_groups||[];if(!fixtureToken){showMessage("This fixture is currently unavailable for online responses.",true);return;}showAvailability();if(home.classList.contains("fixture-entry"))fixtureBox.hidden=false;el("form-heading").textContent="Player availability";el("form-intro").textContent="Choose an availability for each child.";el("parent-name-group").hidden=true;el("parent-name").value=parentName;el("add-child").hidden=false;el("add-child").disabled=false;el("submit-button").hidden=true;el("submit-button").textContent="Submit availability";childrenBox.innerHTML="";renderSavedChildAvailability();if(!savedChildren.length)addChild();}
function makeLockToken(){return Array.from(crypto.getRandomValues(new Uint8Array(32))).map(b=>b.toString(16).padStart(2,"0")).join("");}
function stopLockHeartbeat(){if(lockHeartbeatTimer){clearInterval(lockHeartbeatTimer);lockHeartbeatTimer=null;}}
async function releaseParentLock(){
 stopLockHeartbeat();
 const token=activeLockToken;
 activeLockToken=null;
 if(token&&activeSubmission?.edit_token){
  try{await post(URLS.manage,{action:"unlock",edit_token:activeSubmission.edit_token,lock_token:token});}catch(e){console.warn("Unable to release edit lock:",e);}
 }
}
function startLockHeartbeat(){
 stopLockHeartbeat();
 lockHeartbeatTimer=setInterval(async()=>{
  if(!activeLockToken||mode!=="edit"||formBox.hidden)return;
  try{await post(URLS.manage,{action:"heartbeat",edit_token:activeSubmission.edit_token,lock_token:activeLockToken});}
  catch(e){
   stopLockHeartbeat();editLockLost=true;
   el("submit-button").disabled=true;
   showFormFeedback("Your editing session has expired or been taken over. Cancel and reopen your response before making changes.");
  }
 },25000);
}
async function editResponse(f,s){
 clearFormFeedback();
 if(s.edit_locked){showMessage("This response is currently being edited by another account holder. Please try again shortly.",true);return;}
 if(!s.edit_token){showMessage("Your private edit link needs refreshing. Please return to the Club Portal and select your name again.",true);return;}
 const lockToken=makeLockToken();
 try{await post(URLS.manage,{action:"lock",edit_token:s.edit_token,lock_token:lockToken});}
 catch(e){
  const message=e.message||"Unable to open this response.";
  if(!/currently being edited/i.test(message)){
   await loadHome(parentName);
   showMessage("This response has changed since your event list was loaded. Your event list has been refreshed. Please check the response status and try again.",true);
  }else showMessage(message,true);
  return;
 }
 activeLockToken=lockToken;activeSubmission=s;
 try{
  const latest=await post(URLS.manage,{action:"load",edit_token:s.edit_token});
  if(!latest.submission?.can_edit)throw Error("This fixture is no longer open for amendments.");
  activeSubmission={...s,match_availability:latest.submission.children||[]};
 }catch(e){await releaseParentLock();showMessage(e.message||"Unable to load the latest saved response.",true);return;}
 const latestChildren=activeSubmission.match_availability||[];
 // Anonymised historical rows are excluded by manage_submission. If every
 // previous child was anonymised, allow the parent to add a current child.
 editLockLost=false;mode="edit";activeFixture=f;groups=f.age_groups||[];
 showAvailability();if(home.classList.contains("fixture-entry"))fixtureBox.hidden=false;el("form-heading").textContent="Your response";el("form-intro").textContent="Choose an availability for each child.";el("parent-name-group").hidden=true;el("parent-name").value=parentName;el("add-child").hidden=false;el("add-child").disabled=false;el("submit-button").hidden=true;childrenBox.innerHTML="";latestChildren.forEach(addChild);renderSavedChildAvailability();
 startLockHeartbeat();
}
el("add-child").addEventListener("click",()=>{addChild();renderSavedChildAvailability();});
el("saved-child-save")?.addEventListener("click",addSavedChild);
el("saved-children-toggle")?.addEventListener("click",()=>{const panel=el("saved-children-panel"),opening=panel.hidden;panel.hidden=!opening;el("saved-children-toggle").setAttribute("aria-expanded",String(opening));el("saved-children-toggle").querySelector("span").textContent=opening?"−":"＋";});
el("saved-child-add-toggle")?.addEventListener("click",()=>{el("saved-child-add-form").hidden=false;el("saved-child-add-toggle").hidden=true;el("saved-child-name").focus();});
el("saved-child-cancel")?.addEventListener("click",()=>{el("saved-child-add-form").hidden=true;el("saved-child-add-toggle").hidden=false;});

async function returnToEvents(){successModal.hidden=true;await releaseParentLock();mode="new";activeSubmission=null;activeFixture=null;fixtureToken=null;home.classList.remove("fixture-entry");const heading=home.querySelector(".sign-in-card h2");if(heading)heading.textContent="Sign in";const intro=home.querySelector(".sign-in-card > p:not(.eyebrow):not(.form-feedback)");if(intro)intro.textContent="View upcoming events and let us know when your child is available.";history.replaceState(null,"",location.pathname);const returnTab=availabilityReturnTab;await loadHome(parentName,parentPin);if(["home","fixtures","account"].includes(returnTab))setParentTab(returnTab);}
el("home-button").addEventListener("click",returnToEvents);
el("cancel-form").addEventListener("click",returnToEvents);
el("success-ok").addEventListener("click",returnToEvents);
el("submission-form").addEventListener("submit",async e=>{e.preventDefault();const cards=[...childrenBox.querySelectorAll(".child-card")];if(!cards.length){showFormFeedback("Please add at least one child.");return;}const list=cards.map(c=>({id:c.dataset.id?Number(c.dataset.id):undefined,saved_child_id:c.dataset.savedChildId?Number(c.dataset.savedChildId):null,child_name:c.querySelector(".child-name").value.trim(),age_group_id:Number(c.querySelector(".child-group").value),school_year:c.querySelector(".child-year").value.trim()||null,availability:c.querySelector(".child-availability").value}));if(list.some(c=>!c.child_name||!c.age_group_id||(c.school_year!==null&&!/^(1[0-3]|[1-9])$/.test(c.school_year)))){showFormFeedback("Please complete each child’s details. School year must be between 1 and 13 if entered.");return;}const b=el("submit-button");b.disabled=true;b.textContent="Saving...";try{if(mode==="edit"){if(editLockLost||!activeLockToken)throw Error("Your editing session has expired. Cancel and reopen your response before saving.");await post(URLS.manage,{action:"update",edit_token:activeSubmission.edit_token,lock_token:activeLockToken,children:list.map(c=>c.id?({id:c.id,availability:c.availability,...(c.saved_child_id?{saved_child_id:c.saved_child_id}:{})}):c)});stopLockHeartbeat();activeLockToken=null;el("add-child").disabled=true;childrenBox.querySelectorAll("input,select").forEach(x=>x.disabled=true);b.textContent="Saved";b.disabled=true;showSuccessPopup("Your availability has been saved successfully.");}else{await post(URLS.submit,{fixture_token:fixtureToken,parent_name:parentName,parent_pin:parentPin,children:list.map(({id,...c})=>c)});mode="submitted";childrenBox.querySelectorAll("input,select").forEach(x=>x.disabled=true);el("add-child").hidden=true;b.textContent="Submitted";b.disabled=true;showSuccessPopup("Your availability has been submitted successfully.");}}catch(err){showFormFeedback(err.message||"Unable to save your response. Please try again.");b.disabled=false;b.textContent=mode==="edit"?"Save changes":"Submit availability";}});
document.addEventListener("visibilitychange",()=>{
 if(document.visibilityState!=="visible"||mode!=="edit"||!activeLockToken)return;
 post(URLS.manage,{action:"heartbeat",edit_token:activeSubmission.edit_token,lock_token:activeLockToken}).catch(()=>{
  stopLockHeartbeat();editLockLost=true;el("submit-button").disabled=true;
  showFormFeedback("Your editing session has expired. Cancel and reopen your response before making changes.");
 });
});
window.addEventListener("pagehide",()=>{if(activeLockToken&&activeSubmission?.edit_token){const token=activeLockToken;activeLockToken=null;stopLockHeartbeat();fetch(URLS.manage,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"unlock",edit_token:activeSubmission.edit_token,lock_token:token}),keepalive:true}).catch(()=>{});}});
async function start(){if(!fixtureToken){home.classList.remove("fixture-entry");showHome();return;}try{const r=await post(URLS.fixture,{token:fixtureToken});groups=r.age_groups||[];activeFixture={...r.fixture,fixture_token:fixtureToken,age_groups:groups};home.classList.add("fixture-entry");hide();showFixture(r);formBox.hidden=true;home.hidden=false;el("lookup-parent-name").value=parentName;el("lookup-parent-pin").value="";const heading=home.querySelector(".sign-in-card h2");if(heading)heading.textContent="Sign in to respond";const intro=home.querySelector(".sign-in-card > p:not(.eyebrow):not(.form-feedback)");if(intro)intro.textContent="Enter your account name and PIN to submit or update availability for this fixture.";}catch(e){showMessage(e.message||"Unable to load this fixture.",true);}}
function parentPushStatus(message, error=false){
 const status=el("parent-push-status");
 if(!status)return;
 status.textContent=message;
 status.classList.toggle("is-error",!!error);
 status.hidden=false;
}
function decodeVapidKey(value){
 const padding="=".repeat((4-value.length%4)%4);
 const raw=atob((value+padding).replace(/-/g,"+").replace(/_/g,"/"));
 return Uint8Array.from(raw,c=>c.charCodeAt(0));
}
async function refreshParentPushSettings(){
 const toggle=el("parent-push-enabled");
 if(!toggle||!parentName||!parentPin)return;
 try{
  const supported="serviceWorker" in navigator&&"PushManager" in window&&"Notification" in window;
  const permission=supported?Notification.permission:"unsupported";
  let subscription=null;
  if(supported&&permission==="granted"){
   try{const registration=await navigator.serviceWorker.getRegistration("/");subscription=registration?await registration.pushManager.getSubscription():null;}catch(_error){}
  }
  const result=await post(URLS.home,{parent_name:parentName,parent_pin:parentPin,action:"parent_push_status",subscription_endpoint:subscription?.endpoint||null});
  const deviceStatus=result.device_status||"unknown";
  const deviceReady=!!subscription&&deviceStatus==="active"&&permission==="granted";
  toggle.checked=result.enabled===true&&deviceReady;
  if(!result.enabled){
   parentPushStatus("Notifications are turned off for this account.");
  }else if(permission==="denied"){
   parentPushStatus("Notifications are enabled on your account, but this browser is blocking them. Allow notifications in your device/browser settings.");
  }else if(!supported){
   parentPushStatus("This browser does not support push notifications.");
  }else if(!subscription){
   parentPushStatus("Your account is enabled, but this browser has no registered push subscription. Turn notifications on to reconnect this device.");
  }else if(deviceStatus==="revoked"){
   parentPushStatus("This device's previous push subscription was rejected by the provider. Turn notifications on to renew it.");
  }else if(deviceReady){
   parentPushStatus("Notifications are enabled and this browser has an active registered subscription. provider delivery is checked when a notification is sent.");
  }else{
   parentPushStatus("Your account is enabled, but this browser's push subscription could not be confirmed. Turn notifications on to reconnect it.");
  }
 }catch(error){
  toggle.checked=false;
  parentPushStatus(error.message||"Unable to load notification settings.",true);
 }
}
el("parent-push-enabled")?.addEventListener("change",async()=>{
 const toggle=el("parent-push-enabled");
 if(!toggle||!parentName||!parentPin)return;
 toggle.disabled=true;
 try{
  if(!toggle.checked){
   await post(URLS.home,{parent_name:parentName,parent_pin:parentPin,action:"set_parent_push_enabled",enabled:false});
   parentPushStatus("Notifications are off. You can turn them back on at any time.");
   return;
  }
  if(!("serviceWorker" in navigator)||!("PushManager" in window)||!("Notification" in window))
   throw Error("This browser does not support push notifications. You can still read updates in the Club Portal.");
  const permission=await Notification.requestPermission();
  if(permission!=="granted")throw Error("Notification permission was not granted. You can change this in your device settings.");
  await navigator.serviceWorker.register("/sw.js",{scope:"/"});
  const ready=await navigator.serviceWorker.ready;
  let subscription=await ready.pushManager.getSubscription();
  const settings=await post(URLS.home,{parent_name:parentName,parent_pin:parentPin,action:"parent_push_status",subscription_endpoint:subscription?.endpoint||null});
  if(!settings.vapid_public_key)throw Error("Push notifications are not configured by the club yet.");
  if(subscription&&settings.device_status==="revoked"){
   await subscription.unsubscribe();
   subscription=null;
  }
  if(!subscription)subscription=await ready.pushManager.subscribe({
   userVisibleOnly:true,applicationServerKey:decodeVapidKey(settings.vapid_public_key)
  });
  await post(URLS.home,{parent_name:parentName,parent_pin:parentPin,action:"save_parent_push_subscription",subscription:subscription.toJSON()});
  toggle.checked=true;
  parentPushStatus("This device has been registered. The provider will confirm delivery when the next notification is sent.");
 }catch(error){
  toggle.checked=false;
  parentPushStatus(error.message||"Unable to update notification settings.",true);
 }finally{toggle.disabled=false;}
});
async function refreshCalendarSubscription(){
 const button=el("calendar-subscribe-button");
 if(!button||!parentName||!parentPin)return;
 try{
  const result=await post(URLS.calendar,{action:"status"});
  button.textContent=result.active?"Replace calendar":"Add to Calendar";
 }catch(error){
  button.textContent="Add to Calendar";
 }
}
el("calendar-subscribe-button")?.addEventListener("click",async()=>{
 const button=el("calendar-subscribe-button");
 if(!parentName||!parentPin)return;
 button.disabled=true;
 const wasReplace=button.textContent==="Replace calendar";
 button.textContent=wasReplace?"Replacing calendar…":"Adding calendar…";
 // Open the destination synchronously so mobile browsers do not block the hand-off after authentication.
 const destination=window.open("about:blank","_blank");
 try{
  const result=await post(URLS.calendar,{action:"create"});
  const feed=result.feed_url;
  const ua=navigator.userAgent||"";
  let target="";
  if(/iPhone|iPad|iPod/i.test(ua)){
   target=feed.replace(/^https:/i,"webcal:");
  }else if(/Android/i.test(ua)){
   const webcal=feed.replace(/^https:/i,"webcal:");
   target="https://calendar.google.com/calendar/r?cid="+encodeURIComponent(webcal);
  }else if(/Windows/i.test(ua)){
   target="https://outlook.live.com/calendar/0/addcalendar?url="+encodeURIComponent(feed)+"&name="+encodeURIComponent("Rushden & Higham RUFC - Mini Section");
  }else{
   const webcal=feed.replace(/^https:/i,"webcal:");
   target="https://calendar.google.com/calendar/r?cid="+encodeURIComponent(webcal);
  }
  if(destination)destination.location.replace(target);
  else window.location.assign(target);
  button.textContent="Replace calendar";
 }catch(error){
  if(destination)destination.close();
  button.textContent=wasReplace?"Replace calendar":"Add to Calendar";
  alert(error.message||"Unable to add the club calendar. Please try again.");
 }finally{button.disabled=false;}
});


/* Parent portal PWA installation */
let deferredParentInstallPrompt = null;

function parentPortalIsInstalled() {
  return window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
}

function setupParentPortalInstall() {
  const card = el("pwa-install-card");
  const button = el("pwa-install-button");
  const help = el("pwa-install-help");
  if (!card || !button || !help) return;

  if (parentPortalIsInstalled() || fixtureToken) {
    card.hidden = true;
    return;
  }

  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  card.hidden = false;

  if (isIOS) {
    help.textContent = "On iPhone or iPad: tap Share in Safari, choose Add to Home Screen, then tap Add.";
    help.hidden = false;
  }

  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    deferredParentInstallPrompt = event;
    card.hidden = parentPortalIsInstalled();
  });

  window.addEventListener("appinstalled", () => {
    deferredParentInstallPrompt = null;
    card.hidden = true;
  });

  button.addEventListener("click", async () => {
    if (deferredParentInstallPrompt) {
      const promptEvent = deferredParentInstallPrompt;
      deferredParentInstallPrompt = null;
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice?.outcome === "accepted") card.hidden = true;
      return;
    }

    if (isIOS) {
      help.textContent = "To install: open this page in Safari, tap the Share button, select Add to Home Screen, then tap Add.";
    } else {
      help.textContent = "Open your browser menu and choose Install app or Add to Home screen. The wording varies by browser.";
    }
    help.hidden = false;
  });
}

setupParentPortalInstall();
start();

// Parent portal PWA: register the root-scoped worker without caching private data.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js", { scope: "/" })
      .catch(error => console.warn("Parent portal offline shell unavailable:", error));
  });
}
