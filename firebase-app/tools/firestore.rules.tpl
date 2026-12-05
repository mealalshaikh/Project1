rules_version = '2';
// مولَّد من tools/firestore.rules.tpl بواسطة tools/gen-rules.mjs. لا تعدّل firestore.rules يدويًا.
// المالك: معرّف حساب ثابت + بريده المؤكَّد. المحاسب يضيف القيود. الشريك المطّلع يشاهد ويرسل طلبات فقط.
// القيود لا تُحذف ولا تُعدَّل؛ التصحيح بقيد عكسي مطابق للقيد الأصلي.
service cloud.firestore {
  match /databases/{database}/documents {
    function signedIn() { return request.auth != null; }
    function isOwner() {
      return signedIn() && request.auth.uid == '%OWNER_UID%'
        && request.auth.token.get('email', '') == '%OWNER_EMAIL%'
        && request.auth.token.get('email_verified', false) == true
        && request.auth.token.get('auth_time', 0) >= %PIN_TIME%;
    }
    function userPath() { return /databases/$(database)/documents/users/$(request.auth.uid); }
    function member() { return get(userPath()).data; }
    function active() {
      return signedIn() && exists(userPath()) && member().active == true && member().get('mustChange', false) == false;
    }
    function canView() { return isOwner() || active(); }
    function canEdit() { return isOwner() || (active() && member().role == 'accountant'); }
    function myName() { return isOwner() ? '%OWNER_NAME%' : member().name; }

    // ---------------------------------------------------------------- الحسابات
    match /users/{uid} {
      allow read: if canView() || (signedIn() && request.auth.uid == uid);
      allow create: if isOwner() && uid != '%OWNER_UID%'
        && request.resource.data.keys().hasOnly(['name', 'email', 'role', 'active', 'mustChange', 'createdAt'])
        && request.resource.data.role in ['accountant', 'partner']
        && request.resource.data.active is bool && request.resource.data.name is string
        && request.resource.data.email is string && request.resource.data.email.size() <= 200
        && request.resource.data.mustChange == true
        && request.resource.data.name.size() > 0 && request.resource.data.name.size() <= 80;
      allow update: if (isOwner() && request.resource.data.role in ['accountant', 'partner']
            && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['role', 'active']))
        || (signedIn() && request.auth.uid == uid
            && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['mustChange'])
            && request.resource.data.mustChange == false);
      allow delete: if false;
    }

    // ---------------------------------------------------------------- القيود
    // سطر القيد: خمسة حقول بالضبط، حساب قابل للترحيل ونوع ضريبة معروف، مدين أو دائن موجب (لا الاثنان)
    // الأعداد الصحيحة والحد الأعلى تُفحص على المجاميع والإجمالي لتوفير حد التقييم في Firebase
    function okLine(l) {
      let d = l.d;
      let c = l.c;
      return l.size() == 5
        // الحقول الثلاثة مفصولة بـ | والبيان لا يحتوي | فلا ينزلق نص من حقل لآخر (والجمع يرفض غير النصوص)
        && (l.a + '|' + l.vat + '|' + l.desc).matches('^(%CODES_RE%)[|](|standard|zero|export|exempt|import|reverse_charge|out_of_scope)[|][^|]{0,200}$')
        && d * c == 0 && d + c > 0;
    }
    function lineAt(ls, n, i) { return n <= i || okLine(ls[i]); }
    function dAt(ls, n, i) { return n > i ? ls[i].d : 0; }
    function cAt(ls, n, i) { return n > i ? ls[i].c : 0; }
    function sumsOk(ls, n, t) {
      let sd = %SUM_D%;
      let sc = %SUM_C%;
      return sd is int && sc is int && sd == t && sc == t;
    }
    function validDate(d) {
      // الشهر واليوم صحيحان، ولا 30 أو 31 فبراير ولا 31 في الأشهر القصيرة
      return d.matches('^20[2-9][0-9]-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$')
        && !d.matches('^.....(02-3.|0[469]-31|11-31)$');
    }
    function pad(n) { return n < 10 ? '0000' : n < 100 ? '000' : n < 1000 ? '00' : n < 10000 ? '0' : ''; }
    // رأس القيد: التاريخ والرقم والوصف وعدد الأسطر وكاتب القيد
    function validHead(e) {
      let parts = e.date.split('-');
      let n = e.lines.size();
      return validDate(e.date)
        // أبعد تاريخ مقبول: اليوم + 32 يومًا (التطبيق يسمح بـ 31 بتوقيت الرياض)
        && timestamp.date(e.year, int(parts[1]), int(parts[2])) <= request.time + duration.value(32, 'd')
        && e.period == parts[0] + '-' + parts[1]
        && e.year == int(parts[0])
        && e.seq is int && e.seq > 0 && e.seq < 100000
        && e.number == 'JE-' + parts[0] + '-' + pad(e.seq) + string(e.seq)
        && e.description is string && e.description.size() > 0 && e.description.size() <= 255
        && e.reference is string && e.reference.size() <= 100
        && e.createdByName is string && e.createdByName.size() <= 80
        && n >= 2 && n <= %N%
        && e.total is int && e.total > 0 && e.total < 10000000000000
        && e.createdBy == request.auth.uid
        && e.isClosing == false;
    }
    // الأسطر والتوازن: مجموع المدين = مجموع الدائن = الإجمالي
    function validLines(e) {
      let ls = e.lines;
      let n = ls.size();
      return %LINES_OK%
        && sumsOk(ls, n, e.total);
    }
    // القيد العكسي: كل سطر صورة مطابقة لسطر الأصل (نفس الحساب والضريبة والبيان، مدين ودائن متبادلان)
    // والأصل نفسه اجتاز فحص الأسطر والتوازن، فلا يُعاد فحصه هنا
    function mirrorAt(ls, os, n, i) {
      return n <= i || (ls[i].diff(os[i]).affectedKeys().hasOnly(['d', 'c'])
        && ls[i].d == os[i].c && ls[i].c == os[i].d);
    }
    function mirrors(e, o) {
      let ls = e.lines;
      let os = o.lines;
      let n = ls.size();
      return n == os.size() && e.total == o.total
        && %MIRROR%;
    }
    // الأصل غير معكوس وليس قيدًا عكسيًا، والعكس لا يسبقه تاريخًا، ويُربط الأصل بهذا القيد في نفس المعاملة
    function reversalOk(e, id) {
      let p = /databases/$(database)/documents/entries/$(e.reversalOf);
      let o = get(p).data;
      return o.reversedBy == null && o.reversalOf == null && e.date >= o.date
        && mirrors(e, o)
        && getAfter(p).data.reversedBy == id;
    }
    function counterPath(year) { return /databases/$(database)/documents/counters/$(string(year)); }
    function entryPath(id) { return /databases/$(database)/documents/entries/$(id); }

    match /entries/{id} {
      allow read: if canView();
      // الإدخال العادي: الرقم التالي تمامًا، والعدّاد يشير لهذا القيد في نفس المعاملة
      allow create: if (canEdit()
          && id.matches('^[A-Za-z0-9_-]{1,64}$')
          && request.resource.data.keys().hasOnly(['number', 'seq', 'year', 'date', 'period', 'description', 'reference', 'lines', 'total', 'createdBy', 'createdByName', 'createdAt', 'reversalOf', 'reversedBy', 'isClosing'])
          && validHead(request.resource.data)
          && request.resource.data.createdByName == (request.auth.uid == '%OWNER_UID%' ? '%OWNER_NAME%' : member().name)
          && request.resource.data.createdAt == request.time
          && request.resource.data.reversedBy == null
          && (exists(counterPath(request.resource.data.year)) ? get(counterPath(request.resource.data.year)).data.last : 0) + 1 == request.resource.data.seq
          && getAfter(counterPath(request.resource.data.year)).data.last == request.resource.data.seq
          && getAfter(counterPath(request.resource.data.year)).data.entryId == id
          && ((request.resource.data.reversalOf == null && validLines(request.resource.data)) || (
                request.resource.data.reversalOf is string && reversalOk(request.resource.data, id))))
        // الاستيراد من نسخة احتياطية أو من النظام القديم: للمالك فقط، وبنفس فحص البنية والتوازن
        || (isOwner()
          && id.matches('^[A-Za-z0-9_-]{1,64}$')
          && request.resource.data.keys().hasOnly(['number', 'seq', 'year', 'date', 'period', 'description', 'reference', 'lines', 'total', 'createdBy', 'createdByName', 'createdAt', 'reversalOf', 'reversedBy', 'isClosing', 'imported'])
          && request.resource.data.imported == true
          && validHead(request.resource.data)
          && validLines(request.resource.data)
          && request.resource.data.createdAt == request.time
          && (request.resource.data.reversedBy == null || request.resource.data.reversedBy is string)
          && (request.resource.data.reversalOf == null || request.resource.data.reversalOf is string));
      // التعديل الوحيد المسموح: ربط القيد بقيده العكسي مرة واحدة
      allow update: if canEdit() && resource.data.reversedBy == null && resource.data.reversalOf == null
        && resource.data.isClosing == false
        && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['reversedBy'])
        && request.resource.data.reversedBy is string
        && getAfter(entryPath(request.resource.data.reversedBy)).data.reversalOf == id;
      allow delete: if false;
    }
    match /counters/{year} {
      allow read: if canView();
      allow create: if year.matches('^20[2-9][0-9]$') && (
          (canEdit() && request.resource.data.keys().hasOnly(['last', 'entryId'])
            && request.resource.data.last == 1
            && getAfter(entryPath(request.resource.data.entryId)).data.seq == 1
            && getAfter(entryPath(request.resource.data.entryId)).data.year == int(year))
          || (isOwner() && request.resource.data.keys().hasOnly(['last', 'entryId'])
            && request.resource.data.last is int && request.resource.data.entryId == ''));
      allow update: if (canEdit() && request.resource.data.keys().hasOnly(['last', 'entryId'])
            && request.resource.data.last == resource.data.last + 1
            && getAfter(entryPath(request.resource.data.entryId)).data.seq == request.resource.data.last
            && getAfter(entryPath(request.resource.data.entryId)).data.year == int(year))
        || (isOwner() && request.resource.data.keys().hasOnly(['last', 'entryId'])
            && request.resource.data.last is int && request.resource.data.last > resource.data.last
            && request.resource.data.entryId == '');
      allow delete: if false;
    }

    // ---------------------------------------------------------------- الموازنة والأهداف
    match /plans/{id} {
      allow read: if canView();
      allow create, update: if canEdit()
        && request.resource.data.keys().hasOnly(['kind', 'account', 'year', 'month', 'amount', 'note', 'updatedBy', 'updatedAt'])
        && request.resource.data.kind in ['expense_budget', 'revenue_budget', 'savings_target', 'capex']
        && request.resource.data.account is string && request.resource.data.account.matches('^(%CODES_RE%)$')
        && request.resource.data.amount is int && request.resource.data.amount >= 0 && request.resource.data.amount < 10000000000000
        && request.resource.data.year is int && request.resource.data.year >= 2020 && request.resource.data.year <= 2100
        && request.resource.data.month is int && request.resource.data.month >= 1 && request.resource.data.month <= 12
        && request.resource.data.get('note', '') is string && request.resource.data.get('note', '').size() <= 255
        && id == request.resource.data.kind + '_' + request.resource.data.account + '_' + string(request.resource.data.year) + '_' + string(request.resource.data.month);
      allow delete: if canEdit();
    }

    // ---------------------------------------------------------------- سجل النشاط (لا يُعدَّل ولا يُحذف)
    match /activity/{id} {
      allow read: if canView();
      allow create: if canView() && request.resource.data.uid == request.auth.uid
        && request.resource.data.name == myName()
        && request.resource.data.at == request.time
        && request.resource.data.keys().hasOnly(['uid', 'name', 'action', 'details', 'entryId', 'at'])
        && request.resource.data.action is string && request.resource.data.action.size() <= 200
        && request.resource.data.get('details', '') is string && request.resource.data.get('details', '').size() <= 500
        && request.resource.data.get('entryId', '') is string && request.resource.data.get('entryId', '').size() <= 64;
      allow update, delete: if false;
    }

    // ---------------------------------------------------------------- طلبات الإضافة والتعديل
    match /requests/{id} {
      allow read: if canView();
      allow create: if canView() && request.resource.data.uid == request.auth.uid
        && request.resource.data.name == myName()
        && request.resource.data.status == 'pending'
        && request.resource.data.keys().hasOnly(['kind', 'entryId', 'entryNumber', 'amount', 'details', 'status', 'uid', 'name', 'createdAt'])
        && request.resource.data.kind in ['add', 'edit', 'other']
        && request.resource.data.entryId is string && request.resource.data.entryId.size() <= 64
        && request.resource.data.entryNumber is string && request.resource.data.entryNumber.size() <= 20
        && request.resource.data.amount is int && request.resource.data.amount >= 0 && request.resource.data.amount < 10000000000000
        && request.resource.data.createdAt == request.time
        && request.resource.data.details is string && request.resource.data.details.size() > 0 && request.resource.data.details.size() <= 2000;
      // المحاسب لا يقرر طلبه هو
      allow update: if canEdit() && resource.data.status == 'pending' && resource.data.uid != request.auth.uid
        && request.resource.data.status in ['done', 'rejected']
        && request.resource.data.decidedBy == request.auth.uid
        && request.resource.data.decidedByName == myName()
        && request.resource.data.decidedAt == request.time
        && request.resource.data.get('note', '') is string && request.resource.data.get('note', '').size() <= 1000
        && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['status', 'note', 'decidedBy', 'decidedByName', 'decidedAt']);
      allow delete: if false;
    }

    match /{document=**} {
      allow read, write: if false;
    }
  }
}
