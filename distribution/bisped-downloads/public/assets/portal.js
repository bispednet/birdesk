/* SPDX-License-Identifier: MIT */
(function () {
  "use strict";

  const root = document.getElementById("portal-app");
  if (!root) return;

  const lang = root.dataset.lang === "en" ? "en" : "it";
  const csrf = root.dataset.csrf || "";
  const tr = (it, en) => (lang === "en" ? en : it);

  const state = {
    user: null,
    groups: [],
    contacts: [],
    tokens: [],
    notifications: [],
    collapsedGroups: new Set(),
    selectedContactId: null,
    draftNewContact: false,
    search: "",
  };

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k.startsWith("on") && typeof v === "function") {
          node.addEventListener(k.slice(2).toLowerCase(), v);
        } else if (v !== undefined && v !== null) {
          node.setAttribute(k, String(v));
        }
      }
    }
    if (children) {
      for (const ch of children) {
        if (ch !== null && ch !== undefined) node.append(ch);
      }
    }
    return node;
  }

  function showNotice(msg, isError) {
    const box = document.getElementById("portal-notice");
    if (!box) return;
    box.textContent = msg;
    box.className = "alert" + (isError ? "" : " is-ok");
    box.hidden = false;
    window.clearTimeout(showNotice._t);
    showNotice._t = window.setTimeout(() => {
      box.hidden = true;
    }, 5000);
  }

  async function api(url, method, body) {
    const headers = {};
    if (method === "POST") {
      headers["Content-Type"] = "application/json";
      headers["X-CSRF-Token"] = csrf;
    }
    const resp = await fetch(url, {
      method,
      headers,
      credentials: "same-origin",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await resp.json().catch(() => ({ ok: false, error: "invalid_response" }));
    if (!resp.ok || !data.ok) {
      throw new Error(data.error || "HTTP " + resp.status);
    }
    return data;
  }

  function setupTabs() {
    const tabs = Array.from(document.querySelectorAll(".portal-tab"));
    const panels = Array.from(document.querySelectorAll(".portal-panel"));
    for (const tab of tabs) {
      tab.addEventListener("click", () => {
        const target = tab.dataset.tab;
        for (const t of tabs) t.setAttribute("aria-selected", String(t === tab));
        for (const p of panels) p.hidden = p.id !== "panel-" + target;
      });
    }
  }

  function activeGroups() {
    return state.groups
      .filter((g) => !g.deleted_at)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  function activeContacts() {
    const q = state.search.trim().toLowerCase();
    return state.contacts
      .filter((c) => !c.deleted_at)
      .filter((c) => {
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          c.birdesk_id.toLowerCase().includes(q) ||
          (c.description || "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  function renderAddressBook() {
    const tree = document.getElementById("ab-tree");
    const right = document.getElementById("ab-right");
    if (!tree || !right) return;

    tree.textContent = "";
    const groups = activeGroups();
    const contacts = activeContacts();
    const validGroupIds = new Set(groups.map((g) => g.id));

    const renderGroupSection = (groupObj, list) => {
      const gid = groupObj ? groupObj.id : "";
      const isCollapsed = state.collapsedGroups.has(gid || "__ungrouped");
      const head = el("div", {
        class: "ab-group-head",
        onClick: () => {
          const key = gid || "__ungrouped";
          if (state.collapsedGroups.has(key)) state.collapsedGroups.delete(key);
          else state.collapsedGroups.add(key);
          renderAddressBook();
        },
      });
      head.append(
        el("span", { text: isCollapsed ? "▸" : "▾" }),
        el("span", { text: "📁" }),
        el("span", { text: groupObj ? groupObj.name : tr("Senza gruppo", "Ungrouped") }),
        el("span", { class: "ab-group-count", text: String(list.length) })
      );
      if (groupObj) {
        const actions = el("span", { class: "ab-group-actions" });
        actions.append(
          el("button", {
            type: "button",
            class: "ab-mini-btn",
            title: tr("Rinomina gruppo", "Rename group"),
            text: "✎",
            onClick: async (ev) => {
              ev.stopPropagation();
              const nextName = window.prompt(tr("Nome del gruppo:", "Group name:"), groupObj.name);
              if (!nextName || !nextName.trim()) return;
              try {
                const res = await api("api/addressbook.php?action=save_group", "POST", {
                  id: groupObj.id,
                  name: nextName.trim(),
                  sort_order: groupObj.sort_order || 0,
                });
                state.groups = res.groups;
                state.contacts = res.contacts;
                renderAddressBook();
                showNotice(tr("Gruppo aggiornato.", "Group updated."));
              } catch (err) {
                showNotice(err.message, true);
              }
            },
          }),
          el("button", {
            type: "button",
            class: "ab-mini-btn",
            title: tr("Elimina gruppo", "Delete group"),
            text: "✕",
            onClick: async (ev) => {
              ev.stopPropagation();
              if (!window.confirm(tr("Eliminare il gruppo? I PC al suo interno resteranno in Senza gruppo.", "Delete group? Devices inside remain under Ungrouped."))) return;
              try {
                const res = await api("api/addressbook.php?action=delete_group", "POST", {
                  id: groupObj.id,
                  name: groupObj.name,
                });
                state.groups = res.groups;
                state.contacts = res.contacts;
                renderAddressBook();
                showNotice(tr("Gruppo eliminato.", "Group deleted."));
              } catch (err) {
                showNotice(err.message, true);
              }
            },
          })
        );
        head.append(actions);
      }
      tree.append(head);

      if (!isCollapsed) {
        for (const c of list) {
          const selected = !state.draftNewContact && state.selectedContactId === c.id;
          const row = el("button", {
            type: "button",
            class: "ab-contact" + (selected ? " is-selected" : ""),
            onClick: () => {
              state.draftNewContact = false;
              state.selectedContactId = c.id;
              renderAddressBook();
            },
          });
          row.append(
            el("span", { text: "🖥" }),
            el("span", { text: c.name }),
            el("small", { text: c.birdesk_id })
          );
          tree.append(row);
        }
      }
    };

    for (const g of groups) {
      const list = contacts.filter((c) => c.group_id === g.id);
      renderGroupSection(g, list);
    }
    const ungrouped = contacts.filter((c) => !c.group_id || !validGroupIds.has(c.group_id));
    if (ungrouped.length > 0 || groups.length === 0) {
      renderGroupSection(null, ungrouped);
    }

    right.textContent = "";
    const selectedContact = state.draftNewContact
      ? { id: "", name: "", birdesk_id: "", password: "", group_id: "", description: "" }
      : contacts.find((c) => c.id === state.selectedContactId) || null;

    if (!selectedContact) {
      const empty = el("div", { class: "empty-ab" }, [
        el("h3", { text: tr("Rubrica centralizzata", "Centralized Address Book") }),
        el("p", {
          text: tr(
            "Seleziona un computer a sinistra per visualizzare o modificare le proprietà, oppure aggiungi un nuovo contatto.",
            "Select a device on the left to edit its properties, or add a new contact."
          ),
        }),
        el("button", {
          type: "button",
          class: "button",
          text: tr("Nuovo contatto", "New contact"),
          onClick: () => {
            state.draftNewContact = true;
            state.selectedContactId = null;
            renderAddressBook();
          },
        }),
      ]);
      right.append(empty);
      return;
    }

    const head = el("div", { class: "ab-right-head" }, [
      el("h2", { text: state.draftNewContact ? tr("Nuovo contatto", "New contact") : tr("Proprietà · " + selectedContact.name, "Properties · " + selectedContact.name) }),
    ]);
    if (!state.draftNewContact && selectedContact.birdesk_id) {
      head.append(
        el("button", {
          type: "button",
          class: "icon-btn",
          text: tr("Copia ID", "Copy ID"),
          onClick: async () => {
            try {
              await navigator.clipboard.writeText(selectedContact.birdesk_id);
              showNotice(tr("ID copiato negli appunti.", "ID copied to clipboard."));
            } catch {
              showNotice(selectedContact.birdesk_id);
            }
          },
        })
      );
    }
    right.append(head);

    const form = el("form", { class: "ab-form-grid" });
    const nameInput = el("input", { type: "text", required: "required", maxlength: "100", value: selectedContact.name });
    const idInput = el("input", { type: "text", required: "required", maxlength: "64", value: selectedContact.birdesk_id });
    const pwInput = el("input", { type: "password", maxlength: "256", value: selectedContact.password || "" });
    const pwToggle = el("button", {
      type: "button",
      class: "pw-toggle",
      text: "👁",
      title: tr("Mostra/nascondi", "Show/hide"),
      onClick: () => {
        pwInput.type = pwInput.type === "password" ? "text" : "password";
      },
    });
    const groupSelect = el("select");
    groupSelect.append(el("option", { value: "", text: tr("Nessun gruppo", "No group") }));
    for (const g of groups) {
      const opt = el("option", { value: g.id, text: g.name });
      if (g.id === selectedContact.group_id) opt.selected = true;
      groupSelect.append(opt);
    }
    const descInput = el("textarea", { maxlength: "1000" });
    descInput.value = selectedContact.description || "";

    form.append(
      el("div", { class: "field" }, [el("label", { text: tr("Nome", "Name") }), nameInput]),
      el("div", { class: "field" }, [el("label", { text: "Birdesk ID" }), idInput]),
      el("div", { class: "field" }, [
        el("label", { text: "Password" }),
        el("div", { class: "pw-row" }, [pwInput, pwToggle]),
      ]),
      el("div", { class: "field" }, [el("label", { text: tr("Gruppo", "Group") }), groupSelect]),
      el("div", { class: "field" }, [el("label", { text: tr("Descrizione", "Description") }), descInput])
    );

    const footer = el("div", { class: "ab-form-actions" });
    if (!state.draftNewContact) {
      footer.append(
        el("button", {
          type: "button",
          class: "btn-danger",
          text: tr("Elimina", "Delete"),
          onClick: async () => {
            if (!window.confirm(tr("Eliminare questo contatto dalla rubrica?", "Delete this contact from your address book?"))) return;
            try {
              const res = await api("api/addressbook.php?action=delete_contact", "POST", { id: selectedContact.id });
              state.groups = res.groups;
              state.contacts = res.contacts;
              state.selectedContactId = null;
              renderAddressBook();
              showNotice(tr("Contatto eliminato.", "Contact deleted."));
            } catch (err) {
              showNotice(err.message, true);
            }
          },
        })
      );
    } else {
      footer.append(el("span"));
    }

    const rightBtns = el("div", { class: "ab-form-actions-right" }, [
      el("button", {
        type: "button",
        class: "icon-btn",
        text: tr("Annulla", "Cancel"),
        onClick: () => {
          state.draftNewContact = false;
          renderAddressBook();
        },
      }),
      el("button", {
        type: "submit",
        class: "button",
        text: tr("Salva", "Save"),
      }),
    ]);
    footer.append(rightBtns);
    form.append(footer);

    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      try {
        const res = await api("api/addressbook.php?action=save_contact", "POST", {
          id: selectedContact.id,
          name: nameInput.value.trim(),
          birdesk_id: idInput.value.replace(/\s+/g, ""),
          password: pwInput.value,
          group_id: groupSelect.value,
          description: descInput.value,
        });
        state.groups = res.groups;
        state.contacts = res.contacts;
        state.draftNewContact = false;
        state.selectedContactId = res.saved_id || selectedContact.id;
        renderAddressBook();
        showNotice(tr("Contatto salvato e sincronizzato.", "Contact saved and synced."));
      } catch (err) {
        showNotice(err.message, true);
      }
    });

    right.append(form);
  }

  function renderProfile() {
    const u = state.user;
    if (!u) return;
    document.getElementById("prof-display-name").value = u.display_name || "";
    document.getElementById("prof-email-notifications").checked = !!u.email_notifications;
    document.getElementById("prof-notify-login").checked = !!u.notify_login;

    const currentPwGroup = document.getElementById("group-current-password");
    if (currentPwGroup) currentPwGroup.hidden = !u.has_password;

    const tbody = document.getElementById("tokens-tbody");
    if (tbody) {
      tbody.textContent = "";
      if (state.tokens.length === 0) {
        tbody.append(
          el("tr", null, [
            el("td", { colspan: "3", text: tr("Nessun client Birdesk Technician connesso.", "No connected Birdesk Technician clients.") }),
          ])
        );
      } else {
        for (const t of state.tokens) {
          tbody.append(
            el("tr", null, [
              el("td", { text: t.device_label }),
              el("td", { text: (t.last_used_at || "").slice(0, 10) }),
              el("td", null, [
                el("button", {
                  type: "button",
                  class: "ab-mini-btn",
                  text: tr("Revoca", "Revoke"),
                  onClick: async () => {
                    try {
                      const res = await api("api/account.php?action=revoke_token", "POST", { token_id: t.id });
                      state.tokens = res.tokens || [];
                      renderProfile();
                      showNotice(tr("Dispositivo scollegato.", "Device disconnected."));
                    } catch (err) {
                      showNotice(err.message, true);
                    }
                  },
                }),
              ]),
            ])
          );
        }
      }
    }
  }

  async function init() {
    setupTabs();

    const searchEl = document.getElementById("ab-search");
    if (searchEl) {
      searchEl.addEventListener("input", () => {
        state.search = searchEl.value;
        renderAddressBook();
      });
    }

    const addGroupBtn = document.getElementById("ab-add-group");
    if (addGroupBtn) {
      addGroupBtn.addEventListener("click", async () => {
        const name = window.prompt(tr("Nome nuovo gruppo:", "New group name:"));
        if (!name || !name.trim()) return;
        try {
          const res = await api("api/addressbook.php?action=save_group", "POST", { name: name.trim() });
          state.groups = res.groups;
          state.contacts = res.contacts;
          renderAddressBook();
          showNotice(tr("Gruppo creato.", "Group created."));
        } catch (err) {
          showNotice(err.message, true);
        }
      });
    }

    const addContactBtn = document.getElementById("ab-add-contact");
    if (addContactBtn) {
      addContactBtn.addEventListener("click", () => {
        state.draftNewContact = true;
        state.selectedContactId = null;
        renderAddressBook();
      });
    }

    const profForm = document.getElementById("profile-form");
    if (profForm) {
      profForm.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        try {
          const res = await api("api/account.php?action=update_profile", "POST", {
            display_name: document.getElementById("prof-display-name").value,
            email_notifications: document.getElementById("prof-email-notifications").checked,
            notify_login: document.getElementById("prof-notify-login").checked,
          });
          state.user = res.user;
          renderProfile();
          showNotice(tr("Preferenze salvate.", "Preferences saved."));
        } catch (err) {
          showNotice(err.message, true);
        }
      });
    }

    const pwForm = document.getElementById("password-form");
    if (pwForm) {
      pwForm.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        try {
          await api("api/account.php?action=change_password", "POST", {
            current_password: document.getElementById("prof-current-pw").value,
            new_password: document.getElementById("prof-new-pw").value,
          });
          pwForm.reset();
          state.user.has_password = true;
          renderProfile();
          showNotice(tr("Password aggiornata.", "Password updated."));
        } catch (err) {
          showNotice(err.message, true);
        }
      });
    }

    const logoutBtn = document.getElementById("portal-logout");
    if (logoutBtn) {
      logoutBtn.addEventListener("click", async () => {
        try {
          await api("api/account.php?action=logout", "POST", {});
        } finally {
          window.location.href = "index.php?lang=" + lang;
        }
      });
    }

    const deleteForm = document.getElementById("delete-account-form");
    if (deleteForm) {
      deleteForm.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        if (!window.confirm(tr("Confermi di voler eliminare definitivamente il tuo account e tutti i contatti in rubrica?", "Confirm permanent deletion of your account and all saved address book entries?"))) return;
        try {
          await api("api/account.php?action=delete_account", "POST", {
            confirm_email: document.getElementById("del-confirm-email").value,
            password: document.getElementById("del-password").value,
          });
          window.location.href = "index.php?lang=" + lang;
        } catch (err) {
          showNotice(err.message, true);
        }
      });
    }

    try {
      const [accRes, abRes] = await Promise.all([
        api("api/account.php?action=me", "GET"),
        api("api/addressbook.php", "GET"),
      ]);
      state.user = accRes.user;
      state.tokens = accRes.tokens || [];
      state.notifications = accRes.notifications || [];
      state.groups = abRes.groups || [];
      state.contacts = abRes.contacts || [];
      const firstActive = state.contacts.find((c) => !c.deleted_at);
      if (firstActive) state.selectedContactId = firstActive.id;
      renderAddressBook();
      renderProfile();
    } catch (err) {
      showNotice(err.message, true);
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
