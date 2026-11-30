(function () {
  var STORAGE_KEY = 'medsphere_offline_medical_id_v1';
  var container = document.getElementById('medical-id-content');
  if (!container) return;

  function sanitizePhone(phone) {
    return String(phone || '').replace(/[^0-9+*#]/g, '');
  }

  function renderEmpty(message) {
    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }
    var p = document.createElement('p');
    p.className = 'muted-small';
    p.textContent = message;
    container.appendChild(p);
  }

  function createField(labelText, valueText, isBlood) {
    var div = document.createElement('div');
    var lbl = document.createElement('span');
    lbl.className = 'field-label';
    lbl.textContent = labelText;
    var val = document.createElement('span');
    val.className = isBlood ? 'field-value blood-pill' : 'field-value';
    val.textContent = valueText;
    div.appendChild(lbl);
    div.appendChild(val);
    return div;
  }

  function createTagSection(labelText, items, tagClass, emptyFallback) {
    var wrap = document.createElement('div');
    var lbl = document.createElement('span');
    lbl.className = 'field-label';
    lbl.textContent = labelText;
    wrap.appendChild(lbl);

    if (!Array.isArray(items) || items.length === 0) {
      var none = document.createElement('p');
      none.className = 'muted-small';
      none.textContent = emptyFallback;
      wrap.appendChild(none);
      return wrap;
    }

    var ul = document.createElement('ul');
    ul.className = 'tag-list';
    for (var i = 0; i < items.length; i += 1) {
      var itemText = typeof items[i] === 'string' ? items[i].trim() : '';
      if (!itemText) continue;
      var li = document.createElement('li');
      li.className = 'tag ' + tagClass;
      li.textContent = itemText;
      ul.appendChild(li);
    }
    wrap.appendChild(ul);
    return wrap;
  }

  try {
    var raw = window.localStorage ? window.localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return;
    var data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return;

    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }

    var grid = document.createElement('div');
    grid.className = 'id-grid';
    grid.appendChild(createField('Patient', String(data.full_name || 'MedSphere Citizen'), false));
    grid.appendChild(createField('Digital Health ID', String(data.digital_health_id || 'UNASSIGNED'), false));
    grid.appendChild(createField('Blood Group', String(data.blood_group || 'Unknown'), true));
    container.appendChild(grid);

    container.appendChild(createTagSection('Allergies', data.allergies, 'tag-danger', 'No allergies cached'));
    container.appendChild(createTagSection('Chronic Conditions', data.chronic_conditions, 'tag-warn', 'No chronic conditions cached'));

    var contactsWrap = document.createElement('div');
    var contactsLbl = document.createElement('span');
    contactsLbl.className = 'field-label';
    contactsLbl.textContent = 'ICE Emergency Contacts';
    contactsWrap.appendChild(contactsLbl);

    var contacts = Array.isArray(data.emergency_contacts) ? data.emergency_contacts : [];
    if (contacts.length === 0) {
      var noContacts = document.createElement('p');
      noContacts.className = 'muted-small';
      noContacts.textContent = 'No emergency contacts cached.';
      contactsWrap.appendChild(noContacts);
    } else {
      var iceList = document.createElement('ul');
      iceList.className = 'ice-list';
      var smsBody =
        'EMERGENCY SOS: I need urgent help. Name: ' +
        String(data.full_name || 'Citizen') +
        ' | DHI: ' +
        String(data.digital_health_id || 'N/A') +
        ' | Blood: ' +
        String(data.blood_group || 'Unknown');

      for (var j = 0; j < contacts.length; j += 1) {
        var contact = contacts[j];
        if (!contact || typeof contact !== 'object') continue;
        var cleanPhone = sanitizePhone(contact.phone);
        if (!cleanPhone) continue;

        var li = document.createElement('li');
        li.className = 'ice-item';

        var info = document.createElement('div');
        var cName = document.createElement('strong');
        cName.textContent = String(contact.name || 'ICE Contact');
        var cMeta = document.createElement('div');
        cMeta.className = 'muted-small';
        cMeta.style.marginTop = '0.1rem';
        cMeta.textContent = String(contact.relation || 'Contact') + ' · ' + cleanPhone;
        info.appendChild(cName);
        info.appendChild(cMeta);

        var links = document.createElement('div');
        links.className = 'ice-links';

        var callA = document.createElement('a');
        callA.className = 'mini-link';
        callA.setAttribute('href', 'tel:' + cleanPhone);
        callA.textContent = 'Call';

        var smsA = document.createElement('a');
        smsA.className = 'mini-link sms';
        smsA.setAttribute('href', 'sms:' + cleanPhone + '?body=' + encodeURIComponent(smsBody));
        smsA.textContent = 'SMS SOS';

        links.appendChild(callA);
        links.appendChild(smsA);
        li.appendChild(info);
        li.appendChild(links);
        iceList.appendChild(li);
      }
      contactsWrap.appendChild(iceList);
    }
    container.appendChild(contactsWrap);

    if (data.updated_at) {
      var synced = document.createElement('p');
      synced.className = 'muted-small';
      synced.textContent = 'Cached snapshot updated: ' + String(data.updated_at);
      container.appendChild(synced);
    }

    var clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-secondary';
    clearBtn.style.marginTop = '0.85rem';
    clearBtn.style.width = '100%';
    clearBtn.textContent = 'Clear Cached Offline Medical ID';
    clearBtn.addEventListener('click', function () {
      try {
        window.localStorage.removeItem(STORAGE_KEY);
      } catch (_e) {}
      renderEmpty('Offline Medical ID snapshot cleared from this device.');
    });
    container.appendChild(clearBtn);
  } catch (_err) {
    renderEmpty('Offline Medical ID snapshot could not be read.');
  }
})();
