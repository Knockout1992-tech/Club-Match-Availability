import { createClient } from "npm:@supabase/supabase-js@2";
const corsHeaders={ "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods":"POST, OPTIONS" };
function response(data:unknown,status=200){return new Response(JSON.stringify(data),{status,headers:{...corsHeaders,"Content-Type":"application/json"}});}
function normalise(v:string){return v.trim().toLowerCase().replace(/\s+/g," ");}
async function derivePinHash(pin:string,saltBase64:string){const salt=Uint8Array.from(atob(saltBase64),(c)=>c.charCodeAt(0));const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(pin),"PBKDF2",false,["deriveBits"]);const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt,iterations:210000,hash:"SHA-256"},key,256);return Array.from(new Uint8Array(bits)).map(b=>b.toString(16).padStart(2,"0")).join("");}
function constantTimeEqual(a:string,b:string){if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}
async function hashToken(token:string){const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token));return Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,"0")).join("");}
function generateToken(){return Array.from(crypto.getRandomValues(new Uint8Array(32))).map(b=>b.toString(16).padStart(2,"0")).join("");}

async function writeSecurityAudit(db:any,eventType:string,outcome:string,severity:string,actorReference:number|null,details:Record<string,unknown>={}){
 try{
  const {error}=await db.from("system_admin_audit_log").insert({
   source_system:"match_availability_parent_portal",severity,event_type:eventType,outcome,
   actor_type:"parent",actor_reference:actorReference===null?null:String(actorReference),details
  });
  if(error)console.error("Security audit write failed:",error.message);
 }catch(error){console.error("Security audit write failed:",error);}
}

async function authenticateParent(db:any,name:string,pin:string){
  const normalised=normalise(name);
  const {data:account,error}=await db.from("match_parent_access")
    .select("id,parent_name,pin_salt,pin_hash,failed_attempts,locked_until")
    .eq("normalised_name",normalised).maybeSingle();
  if(error){console.error("Parent account lookup failed:",{type:typeof error,constructor:error?.constructor?.name,string:String(error),json:JSON.stringify(error),message:error?.message,code:error?.code,details:error?.details,hint:error?.hint});throw new Error("Unable to verify account access");}
  if(!account){
    await writeSecurityAudit(db,"parent_pin_verification","failed","warning",null,{reason:"account_not_found"});
    return {ok:false,status:401,error:"Account not found. Please register first."};
  }
  if(account.locked_until&&new Date(account.locked_until).getTime()>Date.now()){
    await writeSecurityAudit(db,"parent_pin_verification","blocked","warning",Number(account.id),{reason:"account_locked"});
    return {ok:false,status:429,error:"Too many incorrect PIN attempts. Please try again in 10 minutes."};
  }
  return await verifyParentPinAtomically(db,account,pin);
}

async function verifyParentPinAtomically(supabase: any, account: any, pin: string) {
  const suppliedHash = await derivePinHash(pin, account.pin_salt);
  const { data: result, error } = await supabase.rpc("verify_parent_pin_attempt", {
    p_parent_access_id: Number(account.id),
    p_supplied_hash: suppliedHash,
  });
  if (error || !result || typeof result.reason === "undefined" && result.ok !== true) {
    console.error("Parent PIN verification failed:", error?.message);
    throw new Error("Unable to verify account access");
  }
  if (result.ok === true) {
    return { ok: true, account: { ...account, verification_status: result.verification_status ?? account.verification_status ?? "pending" } };
  }
  const reason = result.reason;
  if (reason === "parent_rejected") {
    await writeSecurityAudit(supabase, "parent_access_rejected_login", "denied", "warning", Number(account.id), { reason });
    return { ok: false, status: 403, error: "Your account registration has been declined by the club. Please contact the club administrator if you believe this is incorrect." };
  }
  if (reason === "parent_review_required") {
    await writeSecurityAudit(supabase, "parent_access_review_required", "blocked", "warning", Number(account.id), { reason });
    return { ok: false, status: 403, error: "Your registration is awaiting a club review. Please contact the club administrator." };
  }
  const locked = reason === "five_failed_attempts";
  const blocked = reason === "account_locked";
  const outcome = locked ? "locked_out" : blocked ? "blocked" : "failed";
  const severity = locked ? "critical" : "warning";
  await writeSecurityAudit(supabase, "parent_pin_verification", outcome, severity, Number(account.id), {
    reason: locked ? "five_failed_attempts" : blocked ? "account_locked" : "incorrect_pin",
  });
  return {
    ok: false,
    status: locked || blocked ? 429 : 401,
    error: locked || blocked
      ? "Too many incorrect PIN attempts. Please try again in 10 minutes."
      : "That PIN is incorrect. Please try again.",
  };
}

async function markParentActivity(db:any,parentId:number){
 const {data:membership,error:membershipError}=await db.from("match_parent_family_members").select("family_id").eq("parent_access_id",parentId).maybeSingle();
 if(membershipError)throw new Error("Unable to update family activity");
 const ids=[parentId];
 if(membership?.family_id){
  const {data:members,error}=await db.from("match_parent_family_members").select("parent_access_id").eq("family_id",membership.family_id);
  if(error)throw new Error("Unable to update family activity");
  for(const member of members??[])ids.push(Number(member.parent_access_id));
 }
 const {error:updateError}=await db.from("match_parent_access").update({last_activity_at:new Date().toISOString()}).in("id",[...new Set(ids)]);
 if(updateError)throw new Error("Unable to update account activity");
}
async function familyFor(db:any,parentId:number){
 const {data,error}=await db.from("match_parent_family_members").select("family_id").eq("parent_access_id",parentId).maybeSingle();
 if(error)throw new Error("Unable to load family membership");return data?.family_id??null;
}
export async function mergeFamilySubmissions(db:any,familyId:number,joiningParentId:number){
  // Include existing family responses and only the joining parent's own private
  // responses. A matching display name is never proof of family ownership.
  const {data:allRows,error:rowsError}=await db.from("match_submissions")
   .select("id,fixture_id,parent_name,family_id,updated_at")
   .or(`family_id.eq.${familyId},and(family_id.is.null,last_updated_by_parent_id.eq.${joiningParentId})`);
  if(rowsError)throw new Error("Unable to inspect existing family responses");
  const related=allRows??[];
  const byFixture=new Map<number,any[]>();
  for(const s of related){const list=byFixture.get(Number(s.fixture_id))??[];list.push(s);byFixture.set(Number(s.fixture_id),list);}
  for(const [fixtureId,list] of byFixture){
   list.sort((a,b)=>Number(Boolean(b.family_id))-Number(Boolean(a.family_id))||Number(a.id)-Number(b.id));
   const canonical=list[0];
   for(const other of list.slice(1)){
    const {data:source,error:childErr}=await db.from("match_availability").select("*").eq("submission_id",other.id);
    if(childErr)throw new Error("Unable to combine linked family responses");
    const {data:target,error:targetErr}=await db.from("match_availability").select("*").eq("submission_id",canonical.id);
    if(targetErr)throw new Error("Unable to combine linked family responses");
    const key=(x:any)=>[normalise(x.child_name),Number(x.age_group_id),normalise(x.school_year||"")].join("|");
    const existing=new Map((target??[]).map((x:any)=>[key(x),x]));
    for(const child of source??[]){
     const match=existing.get(key(child)) as any;
     if(match){
      if(new Date(child.updated_at).getTime()>new Date(match.updated_at).getTime()){
       const {error:updateErr}=await db.from("match_availability").update({availability:child.availability,updated_at:child.updated_at}).eq("id",match.id);
       if(updateErr)throw new Error("Unable to reconcile duplicate child response");
      }
      const {error:deleteChildError}=await db.from("match_availability").delete().eq("id",child.id);
      if(deleteChildError)throw new Error("Unable to remove duplicate child response");
     }else{
      const {error:moveErr}=await db.from("match_availability").update({submission_id:canonical.id}).eq("id",child.id);
      if(moveErr)throw new Error("Unable to combine linked family responses");
      existing.set(key(child),child);
     }
    }
    const {error:deleteErr}=await db.from("match_submissions").delete().eq("id",other.id);
    if(deleteErr)throw new Error("Unable to finish combining linked family responses");
   }
   const {error:familyErr}=await db.from("match_submissions").update({family_id:familyId}).eq("id",canonical.id);
   if(familyErr)throw new Error("Unable to enable shared fixture responses");
  }
}
export function createManageParentFamilyHandler(createClientFactory: typeof createClient = createClient, getEnv: (name: string) => string | undefined = (name) => Deno.env.get(name)) {
 return async (req: Request) => {
 if(req.method==="OPTIONS")return new Response("ok",{headers:corsHeaders});
 if(req.method!=="POST")return response({error:"Method not allowed"},405);
 try{
  const body=await req.json();const name=typeof body?.parent_name==="string"?body.parent_name.trim():"";const pin=typeof body?.parent_pin==="string"?body.parent_pin.trim():"";
  if(!name||name.length>100||!/^\d{6}$/.test(pin))return response({error:"Please enter your name and 6-digit PIN."},400);
  const url=getEnv("SUPABASE_URL"),key=getEnv("SUPABASE_SERVICE_ROLE_KEY");if(!url||!key)return response({error:"Service unavailable"},500);
  const db=createClientFactory(url,key,{auth:{autoRefreshToken:false,persistSession:false}});
  const auth=await authenticateParent(db,name,pin);if(!auth.ok)return response({error:auth.error},auth.status);
  const parent=auth.account;const action=body.action||"status";
  let familyId=await familyFor(db,Number(parent.id));
  if(action==="add_child"){
   const childName=typeof body.child_name==="string"?body.child_name.trim():"";
   const ageGroupId=Number(body.age_group_id);
   const schoolYear=typeof body.school_year==="string"?body.school_year.trim():"";
   if(childName.length<1||childName.length>100||!Number.isInteger(ageGroupId)||ageGroupId<1||(schoolYear!==""&&!/^(1[0-3]|[1-9])$/.test(schoolYear))){
    return response({error:"Enter a child name, age group and a valid school year."},400);
   }
   const {data:ageGroup,error:ageGroupError}=await db.from("age_groups")
    .select("id").eq("id",ageGroupId).eq("active",true).maybeSingle();
   if(ageGroupError)throw new Error("Unable to check the selected age group");
   if(!ageGroup)return response({error:"That age group is no longer available. Refresh and try again."},400);
   const seasonParts=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",year:"numeric",month:"numeric"}).formatToParts(new Date());
   const seasonYear=Number(seasonParts.find(part=>part.type==="year")?.value);
   const seasonMonth=Number(seasonParts.find(part=>part.type==="month")?.value);
   const seasonMarker=seasonMonth>=8?seasonYear:seasonYear-1;
   const savedRecord:any={
    child_name:childName,
    age_group_id:ageGroupId,
    school_year:schoolYear||null,
    age_group_advanced_year:seasonMarker,
   };
   // Ownership must remain tied to the parent who created the child, even when shared.
   savedRecord.owner_parent_id=Number(parent.id);
   if(familyId)savedRecord.family_id=familyId;
   const {data:savedChild,error:saveError}=await db.from("match_parent_saved_children")
    .insert(savedRecord).select("id,child_name,age_group_id,school_year").single();
   if(saveError){
    if(saveError.code==="23505")return response({error:"That child is already saved to your family account."},409);
    throw new Error("Unable to save this child");
   }
   await markParentActivity(db,Number(parent.id));
   return response({success:true,saved_child:savedChild});
  }
  if(action==="update_child"){
   const childId=Number(body.child_id);
   const childName=typeof body.child_name==="string"?body.child_name.trim():"";
   const ageGroupId=Number(body.age_group_id);
   const schoolYear=typeof body.school_year==="string"?body.school_year.trim():"";
   if(!Number.isInteger(childId)||childId<1||childName.length<1||childName.length>100||!Number.isInteger(ageGroupId)||ageGroupId<1||(schoolYear!==""&&!/^(1[0-3]|[1-9])$/.test(schoolYear))){
    return response({error:"Enter a child name, age group and a valid school year."},400);
   }
   const {data:ageGroup,error:ageGroupError}=await db.from("age_groups")
    .select("id").eq("id",ageGroupId).eq("active",true).maybeSingle();
   if(ageGroupError)throw new Error("Unable to check the selected age group");
   if(!ageGroup)return response({error:"That age group is no longer available. Refresh and try again."},400);
   let updateQuery=db.from("match_parent_saved_children").update({
    child_name:childName,age_group_id:ageGroupId,school_year:schoolYear||null,age_group_advanced_year:(()=>{const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",year:"numeric",month:"numeric"}).formatToParts(new Date());const y=Number(parts.find(part=>part.type==="year")?.value),m=Number(parts.find(part=>part.type==="month")?.value);return m>=8?y:y-1;})(),updated_at:new Date().toISOString()
   }).eq("id",childId).eq("active",true);
   // Only the parent who originally added a child may edit its saved details.
   updateQuery=updateQuery.eq("owner_parent_id",Number(parent.id));
   const {data:updatedChild,error:updateError}=await updateQuery.select("id,child_name,age_group_id,school_year,owner_parent_id,family_id").maybeSingle();
   if(updateError)throw new Error("Unable to update child details");
   if(!updatedChild)return response({error:"That saved child could not be found. Refresh and try again."},404);
   await markParentActivity(db,Number(parent.id));
   return response({success:true,saved_child:updatedChild});
  }
  if(action==="delete_child"){
   const childId=Number(body.child_id);
   if(!Number.isInteger(childId)||childId<1)return response({error:"Saved child not found."},400);
   const {data:child,error:childError}=await db.from("match_parent_saved_children")
    .select("id,child_name,age_group_id,school_year,owner_parent_id,family_id")
    .eq("id",childId).eq("owner_parent_id",Number(parent.id)).eq("active",true).maybeSingle();
   if(childError)throw new Error("Unable to verify child ownership");
   if(!child)return response({error:"You can only permanently remove children you originally added."},403);
   const {error:anonymiseError}=await db.from("match_availability")
    .update({child_name:"Anonymised child"}).eq("saved_child_id",childId);
   if(anonymiseError)throw new Error("Unable to anonymise historical child responses");

   // Older "remember this child" submissions were saved first and linked later
   // (or not linked at all). Anonymise matching unlinked rows from this parent's
   // own submissions as well, without touching another family member's entries.
   let ownSubmissions:any[]=[];
   if(familyId){
    const {data,error}=await db.from("match_submissions").select("id")
     .eq("family_id",familyId).eq("last_updated_by_parent_id",Number(parent.id));
    if(error)throw new Error("Unable to locate your historical responses");
    ownSubmissions=data??[];
   }else{
    const {data,error}=await db.from("match_submissions").select("id")
     .eq("last_updated_by_parent_id",Number(parent.id)).is("family_id",null);
    if(error)throw new Error("Unable to locate your historical responses");
    ownSubmissions=data??[];
   }
   const ownSubmissionIds=ownSubmissions.map((item:any)=>Number(item.id))
    .filter((id:number)=>Number.isInteger(id)&&id>0);
   if(ownSubmissionIds.length){
    let manualQuery=db.from("match_availability").update({child_name:"Anonymised child"})
     .in("submission_id",ownSubmissionIds).is("saved_child_id",null)
     .eq("child_name",child.child_name).eq("age_group_id",child.age_group_id);
    manualQuery=child.school_year
     ?manualQuery.eq("school_year",child.school_year)
     :manualQuery.is("school_year",null);
    const {error}=await manualQuery;
    if(error)throw new Error("Unable to anonymise historical unlinked child responses");
   }
   const {error:deleteError}=await db.from("match_parent_saved_children").delete()
    .eq("id",childId).eq("owner_parent_id",Number(parent.id));
   if(deleteError)throw new Error("Unable to permanently remove child details");
   await markParentActivity(db,Number(parent.id));
   await writeSecurityAudit(db,"parent_saved_child_deleted","success","warning",Number(parent.id),{saved_child_id:childId});
   return response({success:true});
  }
  if(action==="delete_account"){
   if(body.confirm_delete!==true)return response({error:"Account deletion was not confirmed."},400);
   const parentId=Number(parent.id),parentName=String(parent.parent_name||"");
   const {data:ownedChildren,error:ownedError}=await db.from("match_parent_saved_children")
    .select("id,child_name,age_group_id").eq("owner_parent_id",parentId);
   if(ownedError)throw new Error("Unable to prepare your saved children for deletion");
   let affectedSubmissions:any[]=[];
   if(familyId){
    const {data,error}=await db.from("match_submissions").select("id,last_updated_by_parent_id").eq("family_id",familyId);
    if(error)throw new Error("Unable to locate shared historical responses");
    affectedSubmissions=data??[];
   }else{
    const {data,error}=await db.from("match_submissions").select("id,last_updated_by_parent_id").eq("last_updated_by_parent_id",parentId).is("family_id",null);
    if(error)throw new Error("Unable to locate historical responses");
    affectedSubmissions=data??[];
   }
   const submissionIds=affectedSubmissions.map((item:any)=>Number(item.id));
   const ownedChildIds=(ownedChildren??[]).map((child:any)=>Number(child.id)).filter((id:number)=>Number.isInteger(id)&&id>0);
   if(ownedChildIds.length){
    const {error}=await db.from("match_availability").update({child_name:"Anonymised child"})
     .in("saved_child_id",ownedChildIds);
    if(error)throw new Error("Unable to anonymise historical child names");
   }

   // Manual entries have no saved_child_id. For a private submission every row
   // belongs to this parent; for a shared submission only anonymise unlinked rows
   // where this parent is the recorded last editor, avoiding another parent's
   // independently linked saved-child records.
   const manualSubmissionIds=(affectedSubmissions??[])
    .filter((item:any)=>!familyId||Number(item.last_updated_by_parent_id)===parentId)
    .map((item:any)=>Number(item.id))
    .filter((id:number)=>Number.isInteger(id)&&id>0);
   if(manualSubmissionIds.length){
    const {error}=await db.from("match_availability").update({child_name:"Anonymised child"})
     .in("submission_id",manualSubmissionIds).is("saved_child_id",null);
    if(error)throw new Error("Unable to anonymise historical manual child names");
   }
   const {error:childrenDeleteError}=await db.from("match_parent_saved_children").delete().eq("owner_parent_id",parentId);
   if(childrenDeleteError)throw new Error("Unable to remove children you added");

   let remainingMembers:any[]=[];
   if(familyId){
    const {data,error}=await db.from("match_parent_family_members").select("parent_access_id")
     .eq("family_id",familyId).neq("parent_access_id",parentId);
    if(error)throw new Error("Unable to inspect remaining family access");
    remainingMembers=data??[];
    const {error:linkedByError}=await db.from("match_parent_family_members").update({linked_by_parent_id:null})
     .eq("family_id",familyId).eq("linked_by_parent_id",parentId);
    if(linkedByError)throw new Error("Unable to preserve family membership history");
    const {data:familyRecord,error:familyRecordError}=await db.from("match_parent_families")
     .select("created_by_parent_id").eq("id",familyId).single();
    if(familyRecordError)throw new Error("Unable to inspect family ownership");
    if(Number(familyRecord.created_by_parent_id)===parentId&&remainingMembers.length){
     const {error:familyOwnerError}=await db.from("match_parent_families")
      .update({created_by_parent_id:Number(remainingMembers[0].parent_access_id)}).eq("id",familyId);
     if(familyOwnerError)throw new Error("Unable to transfer family ownership");
    }
    if(remainingMembers.length===1){
     const {data:remainingParent,error:remainingError}=await db.from("match_parent_access")
      .select("parent_name").eq("id",Number(remainingMembers[0].parent_access_id)).single();
     if(remainingError)throw new Error("Unable to preserve the remaining family member's account");
     const {error:submissionUpdateError}=await db.from("match_submissions").update({
      family_id:null,parent_name:remainingParent.parent_name,parent_contact:null,last_updated_by_parent_id:Number(remainingMembers[0].parent_access_id)
     }).eq("family_id",familyId);
     if(submissionUpdateError)throw new Error("Unable to preserve shared availability history");
     const {error:childFamilyError}=await db.from("match_parent_saved_children").update({family_id:null})
      .eq("family_id",familyId);
     if(childFamilyError)throw new Error("Unable to preserve the remaining family member's saved children");
    }else if(remainingMembers.length===0){
     const {error:submissionUpdateError}=await db.from("match_submissions").update({
      family_id:null,parent_name:"Former account holder",parent_contact:null,last_updated_by_parent_id:null
     }).eq("family_id",familyId);
     if(submissionUpdateError)throw new Error("Unable to anonymise historical family responses");
     const {error:childFamilyError}=await db.from("match_parent_saved_children").update({family_id:null})
      .eq("family_id",familyId);
     if(childFamilyError)throw new Error("Unable to detach saved children from the deleted family");
    }else{
     const {error:submissionUpdateError}=await db.from("match_submissions").update({last_updated_by_parent_id:null})
      .eq("family_id",familyId).eq("last_updated_by_parent_id",parentId);
     if(submissionUpdateError)throw new Error("Unable to anonymise historical response attribution");
    }
    const {error:invitesDeleteError}=await db.from("match_parent_family_invitations").delete().eq("invited_by_parent_id",parentId);
    if(invitesDeleteError)throw new Error("Unable to revoke invitations you created");
    const {error:invitesAcceptedError}=await db.from("match_parent_family_invitations").update({accepted_by_parent_id:null}).eq("accepted_by_parent_id",parentId);
    if(invitesAcceptedError)throw new Error("Unable to anonymise invitation history");
    const {error:legacyInvitesDeleteError}=await db.from("match_parent_family_invites").delete().eq("invited_by_parent_id",parentId);
    if(legacyInvitesDeleteError)throw new Error("Unable to revoke legacy invitations");
    const {error:legacyInvitesAcceptedError}=await db.from("match_parent_family_invites").update({accepted_by_parent_id:null}).eq("accepted_by_parent_id",parentId);
    if(legacyInvitesAcceptedError)throw new Error("Unable to anonymise legacy invitation history");
    // Keep membership intact until all family-scoped anonymisation and invitation
    // cleanup has succeeded. If an earlier step fails, account deletion can retry
    // with its family scope still available.
    const {error:memberDeleteError}=await db.from("match_parent_family_members").delete()
     .eq("family_id",familyId).eq("parent_access_id",parentId);
    if(memberDeleteError)throw new Error("Unable to remove your family access");
   }else{
    const {error:submissionUpdateError}=await db.from("match_submissions").update({
     parent_name:"Former account holder",parent_contact:null,last_updated_by_parent_id:null
    }).in("id",submissionIds);
    if(submissionUpdateError)throw new Error("Unable to anonymise historical account details");
   }

   const {error:calendarDeleteError}=await db.from("parent_calendar_subscriptions").delete().eq("parent_access_id",parentId);
   if(calendarDeleteError)throw new Error("Unable to revoke calendar subscriptions");
   const {error:verificationHistoryError}=await db.from("match_parent_verification_history").update({
    parent_access_id:null,parent_name_snapshot:"Former account holder"
   }).eq("parent_access_id",parentId);
   if(verificationHistoryError)throw new Error("Unable to anonymise verification history");
   const {error:registrationReviewError}=await db.from("match_parent_registration_reviews").update({
    linked_parent_access_id:null,original_parent_access_id:null,later_parent_access_id:null,
    submitted_parent_name:"Former account holder"
   }).or("linked_parent_access_id.eq."+parentId+",original_parent_access_id.eq."+parentId+",later_parent_access_id.eq."+parentId);
   if(registrationReviewError)throw new Error("Unable to anonymise registration review history");

   const randomSalt=crypto.getRandomValues(new Uint8Array(16));
   const saltBase64=btoa(String.fromCharCode(...randomSalt));
   const randomPin=Array.from(crypto.getRandomValues(new Uint8Array(4))).map(v=>String(v%10)).join("");
   const anonymisedName="Deleted account holder "+parentId;
   const {error:accountError}=await db.from("match_parent_access").update({
    parent_name:anonymisedName,normalised_name:normalise(anonymisedName),
    pin_salt:saltBase64,pin_hash:await derivePinHash(randomPin,saltBase64),
    failed_attempts:0,locked_until:null,disabled_at:new Date().toISOString(),
    family_id:null,verification_note:null,rejection_reason:null,updated_at:new Date().toISOString()
   }).eq("id",parentId);
   if(accountError)throw new Error("Unable to securely close your account");
   await writeSecurityAudit(db,"parent_account_deleted","success","warning",parentId,{
    saved_children_removed:(ownedChildren??[]).length,family_id:familyId,remaining_family_members:remainingMembers.length
   });
   return response({success:true,account_deleted:true});
  }
  if(action==="status"){
   if(!familyId)return response({success:true,family:null,members:[],invitations:[]});
   const {data:members,error:memberErr}=await db.from("match_parent_family_members").select("parent_access_id,joined_at,linked_parent:match_parent_access!match_parent_family_members_parent_access_id_fkey(parent_name)").eq("family_id",familyId).order("joined_at");
   if(memberErr)throw new Error("Unable to load linked family members");
   const {data:invites,error:inviteErr}=await db.from("match_parent_family_invitations").select("id,invited_by_parent_id,expires_at,created_at").eq("family_id",familyId).is("accepted_at",null).is("revoked_at",null).gt("expires_at",new Date().toISOString()).order("created_at",{ascending:false});
   if(inviteErr)throw new Error("Unable to load invitations");
   return response({success:true,family:{id:familyId},members:(members??[]).map((m:any)=>({parent_name:m.linked_parent?.parent_name,joined_at:m.joined_at,is_you:Number(m.parent_access_id)===Number(parent.id)})),invitations:invites??[]});
  }
  if(action==="create_invite"){
   if(!familyId){
    const {data:family,error:familyErr}=await db.from("match_parent_families").insert({created_by_parent_id:parent.id}).select("id").single();
    if(familyErr||!family)throw new Error("Unable to create family sharing");
    familyId=family.id;
    const {error:memberErr}=await db.from("match_parent_family_members").insert({family_id:familyId,parent_access_id:parent.id,linked_by_parent_id:parent.id});
    if(memberErr)throw new Error("Unable to activate family sharing");
   }
   const token=generateToken(),expires=new Date(Date.now()+24*60*60*1000).toISOString();
   const {error}=await db.from("match_parent_family_invitations").insert({family_id:familyId,invited_by_parent_id:parent.id,token_hash:await hashToken(token),expires_at:expires});
   if(error)throw new Error("Unable to create invitation");
   await markParentActivity(db,Number(parent.id));
   await writeSecurityAudit(db,"parent_family_invitation_created","success","info",Number(parent.id),{family_id:Number(familyId)});
   return response({success:true,invite_url:"https://rhrufc-mini.pages.dev/?family_invite="+token,expires_at:expires});
  }
  if(action==="accept_invite"){
    const token=typeof body.invite_token==="string"?body.invite_token:"";
    if(token.length<32||token.length>256){
     await writeSecurityAudit(db,"parent_family_invitation_validation","failed","warning",Number(parent.id),{reason:"invalid_invitation_token_format"});
     return response({error:"This invitation link is invalid."},400);
    }
    const tokenHash=await hashToken(token);
    // If the invitation was already consumed but the subsequent multi-step
    // family merge failed, allow only the newly linked member to retry it.
    // This makes partial merges recoverable without reopening the invitation
    // or granting access to a different family.
    const {data:priorInvite,error:priorInviteError}=await db.from("match_parent_family_invitations")
     .select("family_id,accepted_at,accepted_by_parent_id").eq("token_hash",tokenHash).maybeSingle();
    if(priorInviteError)throw new Error("Unable to verify invitation status");
    if(priorInvite?.accepted_at){
     if(Number(priorInvite.accepted_by_parent_id)!==Number(parent.id)){
      return response({error:"This invitation has expired, already been used or was cancelled. Ask the account holder to send a new invitation."},410);
     }
     const acceptedFamilyId=Number(priorInvite.family_id);
     const currentFamilyId=await familyFor(db,Number(parent.id));
     if(!Number.isInteger(acceptedFamilyId)||acceptedFamilyId<1||Number(currentFamilyId)!==acceptedFamilyId){
      return response({error:"This invitation has expired, already been used or was cancelled. Ask the account holder to send a new invitation."},410);
     }
     await mergeFamilySubmissions(db,acceptedFamilyId,Number(parent.id));
     await markParentActivity(db,Number(parent.id));
     await writeSecurityAudit(db,"parent_family_merge_recovered","success","info",Number(parent.id),{family_id:acceptedFamilyId});
     return response({success:true,accepted:true,recovered:true});
    }
    const {data:acceptResult,error:acceptError}=await db.rpc("accept_parent_family_invitation",{
     p_token_hash:tokenHash,
     p_parent_access_id:Number(parent.id),
    });
    if(acceptError){
     console.error("Family invitation acceptance failed:",acceptError.message);
     throw new Error("Unable to accept invitation");
    }
    if(!acceptResult?.ok){
     const reason=acceptResult?.reason;
     if(reason==="parent_rejected")return response({error:"Your account registration has been declined by the club and cannot join family sharing."},403);
     if(reason==="parent_review_required")return response({error:"Your account registration is awaiting club review and cannot join family sharing yet."},403);
     if(reason==="account_disabled")return response({error:"Your account is no longer active."},403);
     await writeSecurityAudit(db,"parent_family_invitation_validation",
      reason==="already_linked_to_different_family"?"denied":"failed","warning",Number(parent.id),{reason:reason||"invitation_unavailable"});
     if(reason==="already_linked_to_different_family"){
      return response({error:"Your account is already linked to another family. Please unlink it first."},409);
     }
     if(reason==="invalid_request"||reason==="parent_not_found"){
      return response({error:"This invitation link is invalid."},400);
     }
     return response({error:"This invitation has expired, already been used or was cancelled. Ask the account holder to send a new invitation."},410);
    }
    familyId=Number(acceptResult.family_id);
    await mergeFamilySubmissions(db,familyId,Number(parent.id));
    await markParentActivity(db,Number(parent.id));
    await writeSecurityAudit(db,"parent_family_invitation_accepted","success","info",Number(parent.id),{family_id:familyId});
    return response({success:true,accepted:true});
   }
   if(action==="revoke_invite"){
   const id=Number(body.invitation_id);if(!Number.isInteger(id)||id<1||!familyId)return response({error:"Invitation not found."},404);
   const {data:invite,error}=await db.from("match_parent_family_invitations").select("id").eq("id",id).eq("family_id",familyId).eq("invited_by_parent_id",parent.id).is("accepted_at",null).is("revoked_at",null).maybeSingle();
   if(error||!invite)return response({error:"Invitation is no longer available."},404);
   const {error:updateErr}=await db.from("match_parent_family_invitations").update({revoked_at:new Date().toISOString()}).eq("id",id);
   if(updateErr)throw new Error("Unable to revoke invitation");await markParentActivity(db,Number(parent.id));await writeSecurityAudit(db,"parent_family_invitation_revoked","success","info",Number(parent.id),{family_id:Number(familyId)});return response({success:true});
  }
  if(action==="unlink"){
   if(!familyId)return response({success:true});
   const {data:members,error}=await db.from("match_parent_family_members").select("parent_access_id").eq("family_id",familyId);
   if(error)throw new Error("Unable to load family members");
   const remaining=(members??[]).filter((m:any)=>Number(m.parent_access_id)!==Number(parent.id));
   if(remaining.length===0){
    const {error:subErr}=await db.from("match_submissions").update({
     family_id:null,last_updated_by_parent_id:null,parent_name:"Former account holder"
    }).eq("family_id",familyId);if(subErr)throw new Error("Unable to separate shared responses");
   }else if(remaining.length===1){
    const {data:owner,error:ownerErr}=await db.from("match_parent_access").select("parent_name").eq("id",remaining[0].parent_access_id).single();
    if(ownerErr)throw new Error("Unable to preserve the remaining family responses");
    const {error:subErr}=await db.from("match_submissions").update({
     family_id:null,parent_name:owner.parent_name,last_updated_by_parent_id:Number(remaining[0].parent_access_id)
    }).eq("family_id",familyId);if(subErr)throw new Error("Unable to separate shared responses");
   }else{
    // Remaining family members retain access through family_id; remove the departing parent's private fallback.
    const {error:subErr}=await db.from("match_submissions").update({last_updated_by_parent_id:null})
     .eq("family_id",familyId).eq("last_updated_by_parent_id",Number(parent.id));
    if(subErr)throw new Error("Unable to separate departing parent access");
   }
   // Unlinking must also stop sharing saved children created by the departing parent.
   // When one member remains, the family is dissolved and all saved children become private.
   let childSharingQuery=db.from("match_parent_saved_children").update({family_id:null}).eq("family_id",familyId);
   if(remaining.length>1)childSharingQuery=childSharingQuery.eq("owner_parent_id",Number(parent.id));
   const {error:childSharingError}=await childSharingQuery;
   if(childSharingError)throw new Error("Unable to remove saved-child family sharing");

   // Revoke invitations before removing membership so a failed revocation
   // cannot leave a live invitation behind after the parent has been unlinked.
   let inviteRevokeQuery=db.from("match_parent_family_invitations")
    .update({revoked_at:new Date().toISOString()})
    .eq("family_id",familyId).is("accepted_at",null).is("revoked_at",null);
   if(remaining.length>1)inviteRevokeQuery=inviteRevokeQuery.eq("invited_by_parent_id",Number(parent.id));
   const {error:inviteRevokeError}=await inviteRevokeQuery;
   if(inviteRevokeError)throw new Error("Unable to revoke outstanding family invitations");

   const {error:delErr}=await db.from("match_parent_family_members").delete().eq("family_id",familyId).eq("parent_access_id",parent.id);
   if(delErr)throw new Error("Unable to remove family access");
   await markParentActivity(db,Number(parent.id));
   await writeSecurityAudit(db,"parent_family_unlinked","success","warning",Number(parent.id),{family_id:Number(familyId)});
   return response({success:true});
  }
  return response({error:"Unknown family action"},400);
 }catch(error){console.error("manage_parent_family:",error);return response({error:"Unable to complete the family account request. Please try again."},500);}
};
}

if (import.meta.main) Deno.serve(createManageParentFamilyHandler());
