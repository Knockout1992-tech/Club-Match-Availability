/* First-aid contents catalogue and per-bag records.
   System Admin protected through PIN-verified RPCs. */
(function () {
    const today = () => new Date().toISOString().slice(0, 10);
    const dateLabel = value => value ? new Date(value + "T00:00:00").toLocaleDateString("en-GB") : "—";
    const bagById = id => (firstAiderAdminData?.equipment_bags || []).find(b => Number(b.id) === Number(id));
    const catalogue = () => firstAiderAdminData?.master_contents || [];
    const contentsScreenStyles = `<style>
.fa-contents-screen{max-width:960px!important;margin:0 auto!important;padding:clamp(14px,3vw,24px)!important}
.fa-contents-screen{padding-bottom:112px!important}
.fa-contents-screen .fa-catalogue-list{display:flex!important;flex-direction:column!important;gap:9px!important}
.fa-contents-screen .fa-catalogue-row{display:grid!important;grid-template-columns:minmax(0,1fr) auto!important;align-items:center!important;gap:12px!important;padding:12px 14px!important;border:1px solid #e5e5e5!important;border-radius:12px!important;background:#fff!important}
.fa-contents-screen .fa-catalogue-copy{display:flex!important;flex-direction:column!important;gap:5px!important;min-width:0!important}
.fa-contents-screen .fa-catalogue-copy strong{font-size:13px!important;line-height:1.3!important}
.fa-contents-screen .fa-catalogue-copy span{margin:0!important;font-size:10px!important}
.fa-contents-screen .fa-catalogue-actions{display:flex!important;flex:0 0 auto!important;gap:6px!important;width:auto!important;flex-wrap:nowrap!important}
.fa-contents-screen .fa-catalogue-actions button{display:inline-flex!important;width:auto!important;min-width:0!important;min-height:32px!important;height:32px!important;padding:5px 9px!important;margin:0!important;font-size:10px!important;white-space:nowrap!important}
.fa-contents-screen .system-admin-nav{position:fixed!important;z-index:1000!important;left:50%!important;bottom:0!important;transform:translateX(-50%)!important;display:grid!important;grid-template-columns:repeat(4,minmax(0,1fr))!important;width:min(100%,960px)!important;box-sizing:border-box!important;margin:0!important;padding:9px 10px calc(9px + env(safe-area-inset-bottom))!important;border-top:1px solid #343434!important;background:#171717!important;box-shadow:0 -8px 24px rgba(0,0,0,.14)!important}
.fa-contents-screen .system-admin-nav button{display:flex!important;flex-direction:column!important;align-items:center!important;justify-content:center!important;gap:4px!important;min-width:0!important;min-height:52px!important;padding:5px 3px!important;border:0!important;background:transparent!important;color:#bdbdbd!important;font-size:10px!important;font-weight:750!important}
.fa-contents-screen .system-admin-nav button.is-active{background:#303030!important;color:#fff!important}
.fa-contents-screen .system-admin-nav svg{width:20px!important;height:20px!important;fill:none!important;stroke:currentColor!important;stroke-width:1.7!important;stroke-linecap:round!important;stroke-linejoin:round!important}
@media(max-width:480px){.fa-contents-screen .fa-catalogue-row{grid-template-columns:minmax(0,1fr)!important}.fa-contents-screen .fa-catalogue-actions{flex-wrap:wrap!important;justify-content:flex-start!important}}
.fa-contents-screen .sp-form-panel{display:block!important;width:100%!important;box-sizing:border-box!important;margin:16px 0!important;padding:18px!important;border:1px solid #dedede!important;border-radius:14px!important;background:#fff!important}
.fa-contents-screen .sp-form-panel h3{margin:0 0 14px!important;font-size:16px!important;line-height:1.35!important}
.fa-contents-screen .form-group{display:block!important;margin:0 0 18px!important}
.fa-contents-screen .form-group>label{display:block!important;margin:0 0 8px!important;font-size:13px!important;font-weight:750!important}
.fa-contents-screen .text-input,.fa-contents-screen input[type=date],.fa-contents-screen select{box-sizing:border-box!important;width:100%!important;min-height:46px!important;margin-top:8px!important;padding:10px 12px!important;border:1px solid #c9c9c9!important;border-radius:9px!important;background:#fff!important;color:#222!important;font-size:15px!important}
.fa-contents-screen .fa-bag-items{display:flex!important;flex-direction:column!important;gap:18px!important;width:100%!important}
.fa-contents-screen .fa-bag-item{box-sizing:border-box!important;display:flex!important;flex-direction:column!important;align-items:stretch!important;gap:18px!important;width:100%!important;min-width:0!important;padding:18px!important;border:1px solid #d8d8d8!important;border-radius:14px!important;background:#fafafa!important}
.fa-contents-screen .fa-bag-item-head{display:flex!important;flex-direction:column!important;align-items:flex-start!important;gap:9px!important;width:100%!important;padding:0 0 14px!important;border-bottom:1px solid #dedede!important}
.fa-contents-screen .fa-bag-item-head strong{display:block!important;width:100%!important;font-size:16px!important;line-height:1.4!important;color:#202020!important}
.fa-contents-screen .fa-item-alert,.fa-contents-screen .fa-item-ok{display:inline-flex!important;align-self:flex-start!important;padding:6px 11px!important;border-radius:20px!important;font-size:11px!important;font-weight:800!important;line-height:1.25!important;background:#fde8e8!important;color:#a51f1f!important}
.fa-contents-screen .fa-item-ok{background:#e6f4eb!important;color:#176b37!important}
.fa-contents-screen .fa-bag-item-fields{display:grid!important;grid-template-columns:minmax(0,1fr)!important;gap:16px!important;width:100%!important;margin:0!important}
.fa-contents-screen .fa-bag-item-fields label{display:block!important;width:100%!important;font-size:13px!important;font-weight:750!important;line-height:1.4!important;color:#444!important}
.fa-contents-screen .fa-bag-item-fields input,.fa-contents-screen .fa-bag-item-fields select{display:block!important;box-sizing:border-box!important;width:100%!important;min-height:46px!important;margin-top:8px!important;padding:10px 12px!important;border:1px solid #c9c9c9!important;border-radius:9px!important;background:#fff!important;font-size:15px!important}
.fa-contents-screen .fa-bag-item-foot{display:flex!important;flex-direction:column!important;align-items:stretch!important;gap:14px!important;width:100%!important;padding-top:14px!important;border-top:1px solid #dedede!important;font-size:13px!important;line-height:1.5!important;color:#555!important}
.fa-contents-screen .fa-bag-item-foot>div{display:flex!important;align-items:center!important;justify-content:flex-start!important;gap:10px!important;flex-wrap:wrap!important;width:100%!important}
.fa-contents-screen .fa-checked-label{display:inline-flex!important;align-items:center!important;gap:8px!important;font-size:13px!important;font-weight:700!important}
.fa-contents-screen .fa-checked-label input{width:18px!important;height:18px!important;margin:0!important}
.fa-contents-screen .fa-bag-item-foot button,.fa-contents-screen .fa-catalogue-actions button{width:auto!important;min-height:38px!important;padding:8px 13px!important;font-size:12px!important;white-space:nowrap!important}
.fa-contents-screen .fa-catalogue-list{display:flex!important;flex-direction:column!important;gap:12px!important}
.fa-contents-screen .fa-catalogue-row{display:flex!important;flex-wrap:wrap!important;align-items:center!important;justify-content:space-between!important;gap:14px!important;padding:15px!important;border:1px solid #dedede!important;border-radius:12px!important;background:#fafafa!important}
.fa-contents-screen .fa-catalogue-copy{flex:1 1 180px!important;min-width:0!important}
.fa-contents-screen .fa-catalogue-copy strong{display:block!important;font-size:14px!important;line-height:1.4!important;color:#222!important}
.fa-contents-screen .fa-catalogue-copy span{display:block!important;margin-top:6px!important;font-size:11px!important;line-height:1.4!important;color:#777!important}
.fa-contents-screen .fa-catalogue-actions{display:flex!important;flex-wrap:wrap!important;gap:8px!important}
.fa-contents-screen .fa-expiry-toggle{display:flex!important;align-items:flex-start!important;gap:12px!important;padding:14px!important;border:1px solid #ddd!important;border-radius:11px!important;background:#fafafa!important}
.fa-contents-screen .fa-expiry-toggle input{flex:0 0 auto!important;width:18px!important;height:18px!important;margin:2px 0 0!important}
.fa-contents-screen .fa-expiry-toggle span,.fa-contents-screen .fa-expiry-toggle strong,.fa-contents-screen .fa-expiry-toggle small{display:block!important;line-height:1.45!important}
.fa-contents-screen .fa-expiry-toggle strong{font-size:13px!important}
.fa-contents-screen .fa-expiry-toggle small{margin-top:4px!important;font-size:11px!important;color:#777!important}
.fa-contents-screen .fa-content-nav{display:grid!important;grid-template-columns:repeat(4,minmax(0,1fr))!important;gap:7px!important;margin:20px 0 4px!important}
.fa-contents-screen .fa-content-nav button{display:flex!important;align-items:center!important;justify-content:center!important;min-width:0!important;min-height:48px!important;padding:8px 4px!important;border:1px solid #dedede!important;border-radius:11px!important;background:#f7f7f7!important;color:#555!important;font-size:10px!important;font-weight:750!important}
.fa-contents-screen .fa-content-nav button.is-active{background:#242424!important;border-color:#242424!important;color:#fff!important}
@media(max-width:480px){.fa-contents-screen{padding:12px!important}.fa-contents-screen .sp-form-panel{padding:15px!important}.fa-contents-screen .fa-bag-item{padding:16px!important}.fa-contents-screen .fa-content-nav button{font-size:9px!important}}
</style>`;

    window.showFirstAidMasterContents = function (editId) {
        if (!requireSystemAdminSession() || !firstAiderAdminData) return;
        const items = catalogue();
        const edit = editId == null ? null : items.find(i => Number(i.id) === Number(editId));
        if (editId != null && !edit) return;
        const rows = items.map(item => `
            <div class="fa-catalogue-row">
              <div class="fa-catalogue-copy">
                <strong>${firstAiderEscape(item.item_name)}</strong>
                <span class="fa-catalogue-expiry ${item.expiry_required ? "is-required" : ""}">${item.expiry_required ? "Expiry required" : "No expiry required"}${item.active ? "" : " · Archived"}</span>
              </div>
              <div class="fa-catalogue-actions">
                <button class="secondary-button small-button" onclick="showFirstAidMasterContents(${Number(item.id)})">Edit</button>
                ${item.active ? `<button class="secondary-button small-button" onclick="archiveFirstAidMasterContent(${Number(item.id)})">Archive</button>` : ""}
                <button class="red-button small-button" onclick="deleteFirstAidMasterContent(${Number(item.id)})">Delete</button>
              </div>
            </div>`).join("");
        renderShell(`
          <div class="card season-planner-shell sp-event-editor-page fa-editor-page fa-admin fa-contents-screen">${contentsScreenStyles}
            <button class="back-button" onclick="setFirstAiderPanel('equipment')">← Equipment register</button>
            <div class="sp-editor-page-heading"><div><h2>Master contents</h2><p>Reusable equipment items. Expiry and check details are recorded separately for each bag.</p></div></div>
            <section class="sp-form-panel"><h3>${edit ? "Edit catalogue item" : "Add catalogue item"}</h3>
              <div class="form-group"><label for="fa-master-name">Item name</label><input id="fa-master-name" class="text-input" maxlength="100" value="${firstAiderEscape(edit?.item_name || "")}" placeholder="e.g. Sterile dressing"></div>
              <div class="fa-expiry-setting">
                <label class="fa-expiry-toggle" for="fa-master-expiry">
                  <input id="fa-master-expiry" type="checkbox" ${edit?.expiry_required ? "checked" : ""}>
                  <span><strong>Expiry date required</strong><small>Missing or expired dates flag affected bags for review.</small></span>
                </label>
              </div>
              <div class="sp-editor-actions"><button class="primary-button" onclick="saveFirstAidMasterContent(${edit ? Number(edit.id) : "null"})">Save item</button></div>
            </section>
            <section class="sp-form-panel"><h3>Catalogue items</h3><div class="fa-catalogue-list">${rows || '<div class="fa-empty">No master contents have been added yet.</div>'}</div></section>
            <nav class="system-admin-nav fa-admin-nav" aria-label="First-aider sections"><button type="button" data-panel="coverage" onclick="setFirstAiderPanel(this.dataset.panel)"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="8" height="7" rx="1"></rect><rect x="13" y="4" width="8" height="7" rx="1"></rect><rect x="3" y="13" width="8" height="7" rx="1"></rect><rect x="13" y="13" width="8" height="7" rx="1"></rect></svg><span>Coverage</span></button><button type="button" data-panel="volunteers" onclick="setFirstAiderPanel(this.dataset.panel)"><svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"></circle><path d="M3 20v-1a6 6 0 0 1 12 0v1M16 5a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 5v1"></path></svg><span>Volunteers</span></button><button type="button" data-panel="equipment" onclick="setFirstAiderPanel(this.dataset.panel)"><svg viewBox="0 0 24 24"><path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5zM4 7.5 12 12l8-4.5M12 12v9"></path></svg><span>Equipment</span></button><button type="button" data-panel="master" class="is-active" onclick="setFirstAiderPanel(this.dataset.panel)"><svg viewBox="0 0 24 24"><path d="M5 4.5h14v15H5zM8 8h8M8 12h8M8 16h5"></path></svg><span>Master contents</span></button></nav>
          </div>`);
    };

    window.saveFirstAidMasterContent = async function (id) {
        if (!requireSystemAdminSession()) return;
        const name = document.getElementById("fa-master-name")?.value?.trim() || "";
        const expiry = document.getElementById("fa-master-expiry")?.checked === true;
        if (!name) { await appAlert("Enter an item name.", "Item name required", "warning"); return; }
        const { data, error } = await supabaseClient.rpc("save_first_aid_master_content", {
            system_admin_pin: currentSystemAdminPIN, requested_id: id == null ? null : Number(id),
            requested_name: name, requested_expiry_required: expiry, requested_active: true
        });
        if (error || !data?.success) { await appAlert(data?.message || error?.message || "The item could not be saved.", "Save failed", "danger"); return; }
        if (!await loadFirstAiderAdminData()) return;
        showFirstAidMasterContents();
    };

    window.archiveFirstAidMasterContent = async function (id) {
        if (!requireSystemAdminSession()) return;
        const item = catalogue().find(i => Number(i.id) === Number(id));
        if (!item || !await appConfirm('Archive "' + item.item_name + '"? Existing bag records will be retained.', "Archive item", "Archive")) return;
        const { data, error } = await supabaseClient.rpc("save_first_aid_master_content", {
            system_admin_pin: currentSystemAdminPIN, requested_id: Number(id),
            requested_name: item.item_name, requested_expiry_required: item.expiry_required, requested_active: false
        });
        if (error || !data?.success) { await appAlert(data?.message || error?.message || "The item could not be archived.", "Archive failed", "danger"); return; }
        if (!await loadFirstAiderAdminData()) return;
        showFirstAidMasterContents();
    };

    window.deleteFirstAidMasterContent = async function (id) {
        if (!requireSystemAdminSession()) return;
        const item = catalogue().find(i => Number(i.id) === Number(id));
        if (!item) return;
        if (!await appConfirm(
            'Permanently delete "' + item.item_name + '" from the master catalogue? Items already recorded in bags must be removed first. Archive is safer if you may need the item again.',
            "Delete catalogue item",
            "Delete"
        )) return;
        const { data, error } = await supabaseClient.rpc("delete_first_aid_master_content", {
            system_admin_pin: currentSystemAdminPIN, requested_id: Number(id)
        });
        if (error || !data?.success) {
            await appAlert(data?.message || error?.message || "The item could not be deleted.", "Delete failed", "danger");
            return;
        }
        if (!await loadFirstAiderAdminData()) return;
        showFirstAidMasterContents();
    };

    window.showFirstAidBagContents = function (bagId) {
        if (!requireSystemAdminSession() || !firstAiderAdminData) return;
        const bag = bagById(bagId);
        if (!bag) return;
        const items = bag.contents || [];
        const available = catalogue().filter(i => i.active && !items.some(b => Number(b.master_content_id) === Number(i.id)));
        const options = ['<option value="">Choose an item from master contents</option>'].concat(available.map(i =>
            '<option value="' + Number(i.id) + '">' + firstAiderEscape(i.item_name) + (i.expiry_required ? ' · Expiry required' : '') + '</option>')).join("");
        const rows = items.map(item => {
            const expired = item.expiry_date && item.expiry_date < today();
            const noExpiry = item.expiry_required && !item.expiry_date;
            const issue = expired ? "Expired" : noExpiry ? "Expiry missing" : item.condition_status !== "serviceable" ? (item.condition_status === "missing" ? "Missing" : "Damaged") : !item.checked_at ? "Not checked" : "";
            return `
              <article class="fa-bag-item">
                <div class="fa-bag-item-head"><strong>${firstAiderEscape(item.item_name)}</strong><span class="${issue ? "fa-item-alert" : "fa-item-ok"}">${issue ? firstAiderEscape(issue) : "Recorded"}</span></div>
                <div class="fa-bag-item-fields">
                  <label>Expiry date ${item.expiry_required ? "<b>*</b>" : "· Optional"}<input type="date" id="fa-expiry-${Number(item.id)}" value="${firstAiderEscape(item.expiry_date || "")}"></label>
                  <label>Condition<select id="fa-condition-${Number(item.id)}">
                    <option value="serviceable" ${item.condition_status === "serviceable" ? "selected" : ""}>Serviceable</option>
                    <option value="damaged" ${item.condition_status === "damaged" ? "selected" : ""}>Damaged</option>
                    <option value="missing" ${item.condition_status === "missing" ? "selected" : ""}>Missing</option>
                  </select></label>
                </div>
                <div class="fa-bag-item-foot"><span>${item.checked_at ? "Last checked " + dateLabel(item.checked_at.slice(0,10)) : "Not yet checked"}</span>
                  <div><label class="fa-checked-label"><input type="checkbox" id="fa-checked-${Number(item.id)}" ${item.checked_at ? "checked" : ""}> Checked now</label>
                    <button class="secondary-button small-button" onclick="saveFirstAidBagContent(${Number(item.id)},${Number(bag.id)})">Save</button>
                    <button class="secondary-button small-button" onclick="removeFirstAidBagContent(${Number(item.id)},${Number(bag.id)})">Remove</button>
                  </div>
                </div>
              </article>`;
        }).join("");
        renderShell(`
          <div class="card season-planner-shell sp-event-editor-page fa-editor-page fa-contents-screen">${contentsScreenStyles}
            <button class="back-button" onclick="setFirstAiderPanel('equipment')">← Equipment register</button>
            <div class="sp-editor-page-heading"><div><h2>${firstAiderEscape(bag.bag_name || "First Aid Bag")}</h2><p>Bag contents, expiry dates and item checks.</p></div></div>
            <section class="sp-form-panel"><h3>Add from master contents</h3>
              <div class="form-group"><label for="fa-add-master-item">Select item</label><select id="fa-add-master-item" class="text-input">${options}</select></div>
              <button class="primary-button" onclick="addFirstAidBagContent(${Number(bag.id)})">Add to bag</button>
              ${catalogue().some(i => i.active) ? "" : '<p class="sp-field-hint">Add items to the master contents list first.</p>'}
            </section>
            <section class="sp-form-panel"><h3>Bag contents</h3><p class="sp-field-hint">No quantities or bag-owner stock management. Each selected item has its own expiry and check details.</p>
              <div class="fa-bag-items">${rows || '<div class="fa-empty">No contents have been added to this bag.</div>'}</div>
            </section>
            <nav class="system-admin-nav fa-admin-nav" aria-label="First-aider sections"><button type="button" data-panel="coverage" onclick="setFirstAiderPanel(this.dataset.panel)"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="8" height="7" rx="1"></rect><rect x="13" y="4" width="8" height="7" rx="1"></rect><rect x="3" y="13" width="8" height="7" rx="1"></rect><rect x="13" y="13" width="8" height="7" rx="1"></rect></svg><span>Coverage</span></button><button type="button" data-panel="volunteers" onclick="setFirstAiderPanel(this.dataset.panel)"><svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"></circle><path d="M3 20v-1a6 6 0 0 1 12 0v1M16 5a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 5v1"></path></svg><span>Volunteers</span></button><button type="button" data-panel="equipment" class="is-active" onclick="setFirstAiderPanel(this.dataset.panel)"><svg viewBox="0 0 24 24"><path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5zM4 7.5 12 12l8-4.5M12 12v9"></path></svg><span>Equipment</span></button><button type="button" data-panel="master" onclick="setFirstAiderPanel(this.dataset.panel)"><svg viewBox="0 0 24 24"><path d="M5 4.5h14v15H5zM8 8h8M8 12h8M8 16h5"></path></svg><span>Master contents</span></button></nav>
          </div>`);
    };

    window.addFirstAidBagContent = async function (bagId) {
        if (!requireSystemAdminSession()) return;
        const itemId = Number(document.getElementById("fa-add-master-item")?.value || 0);
        if (!itemId) { await appAlert("Choose an item from the master contents list.", "Select an item", "warning"); return; }
        const { data, error } = await supabaseClient.rpc("add_first_aid_bag_content", {
            system_admin_pin: currentSystemAdminPIN, requested_bag_id: Number(bagId), requested_master_content_id: itemId
        });
        if (error || !data?.success) { await appAlert(data?.message || error?.message || "The item could not be added.", "Add failed", "danger"); return; }
        if (!await loadFirstAiderAdminData()) return;
        showFirstAidBagContents(bagId);
    };

    window.saveFirstAidBagContent = async function (id, bagId) {
        if (!requireSystemAdminSession()) return;
        const item = (bagById(bagId)?.contents || []).find(i => Number(i.id) === Number(id));
        if (!item) return;
        const expiry = document.getElementById("fa-expiry-" + id)?.value || null;
        const condition = document.getElementById("fa-condition-" + id)?.value || "serviceable";
        const checked = document.getElementById("fa-checked-" + id)?.checked === true;
        if (item.expiry_required && !expiry) { await appAlert("This item requires an expiry date.", "Expiry date required", "warning"); return; }
        const { data, error } = await supabaseClient.rpc("update_first_aid_bag_content", {
            system_admin_pin: currentSystemAdminPIN, requested_id: Number(id),
            requested_expiry_date: expiry, requested_condition_status: condition, requested_checked: checked
        });
        if (error || !data?.success) { await appAlert(data?.message || error?.message || "The item could not be saved.", "Save failed", "danger"); return; }
        if (!await loadFirstAiderAdminData()) return;
        showFirstAidBagContents(bagId);
    };

    window.removeFirstAidBagContent = async function (id, bagId) {
        if (!requireSystemAdminSession()) return;
        if (!await appConfirm("Remove this item from the bag? The record will be retained.", "Remove bag item", "Remove")) return;
        const { data, error } = await supabaseClient.rpc("remove_first_aid_bag_content", {
            system_admin_pin: currentSystemAdminPIN, requested_id: Number(id)
        });
        if (error || !data?.success) { await appAlert(data?.message || error?.message || "The item could not be removed.", "Remove failed", "danger"); return; }
        if (!await loadFirstAiderAdminData()) return;
        showFirstAidBagContents(bagId);
    };
})();