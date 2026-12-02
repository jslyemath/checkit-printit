/**
 * checkit-printit's half of the Google Form -- and, since it runs as the
 * form's owner, the one way printit sends email as him (`mail`).
 *
 * Deployed as a web app that executes as the form's owner, so it needs no
 * Cloud project, no OAuth client and no token. printit posts JSON to it.
 *
 * WHAT THIS OWNS, AND WHAT IT DOES NOT
 *
 * It rewrites four things and nothing else: the "what am I selecting for"
 * text, the date confirmation, the due notice, and the skill question with
 * its options and validation. The banner image, the title, the grade cutoffs
 * and the syllabus links are the instructor's, they change on the
 * instructor's schedule, and no field in printit knows any of them. A push
 * that regenerated the form would delete them every week.
 *
 * ITEMS ARE ADDRESSED BY ID
 *
 * Responses are stored against a question's id. Recreating the form changes
 * its URL and strands every response already collected; recreating a question
 * inside it leaves the old answers attached to the old question, so the
 * export grows a dead column every week. The skill question's options change
 * every week and its id must not. So: `describe` reports the ids once,
 * printit records them, and `push` only ever updates.
 *
 * The script this replaces addressed items by type and index --
 * getItems(CHECKBOX)[1] -- which meant inserting one section header above
 * them silently retargeted every write. See reference/control_center.gs.
 *
 * ALL WORDING COMES FROM PRINTIT
 *
 * This file formats nothing. printit sends finished strings, because the
 * number words, the three limiter modes and the phrasing live in
 * availability.py and one copy of them is enough.
 *
 * SETUP
 *
 *   clasp push
 *   Deploy > New deployment > Web app
 *     Execute as:    Me
 *     Who has access: Anyone
 *   Project Settings > Script Properties > add PRINTIT_SECRET
 *
 * "Anyone" is required because a command line cannot sign in to Google. The
 * URL is unguessable and every request must carry the secret, which is what
 * actually protects it -- so treat the URL as a credential and keep it in the
 * course's secrets/ directory.
 */

var SECRET_PROPERTY = 'PRINTIT_SECRET';

/**
 * What this script can do, reported by `ping`. printit refuses to email
 * through a script older than the version that has `mail`, rather than
 * failing on the first student (DESIGN 21). Raise it with any new op.
 *
 *   1  the form ops
 *   2  mail, quota
 */
var VERSION = 2;

/**
 * The page a browser gets: Done.html, shown once Google has granted the
 * script its permissions (DESIGN 32). With no doGet, Google showed a page
 * headed "Error" -- "Script function not found: doGet" -- at the end of
 * every grant. It names nothing: anyone with the address can open it.
 * HtmlService needs no permission of its own.
 */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Done')
      .setTitle('printit')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    if (!secretOk_(body.secret)) {
      return json_({ok: false, error: 'the secret did not match'});
    }
    switch (body.op) {
      case 'ping':
        return json_(identity_());
      case 'rename':
        // Used once, by `form create`, because clasp's --title names the
        // script project and leaves the form itself untitled. Never called
        // by push: the form's title belongs to the instructor.
        FormApp.getActiveForm().setTitle(String(body.payload.title || ''));
        return json_(identity_());
      case 'configure':
        return json_(configure_(body.payload || {}));
      case 'describe':
        return json_({ok: true, items: describe_()});
      case 'responses':
        return json_({ok: true, responses: responses_()});
      case 'push':
        return json_({ok: true, changed: push_(body.payload)});
      case 'addItems':
        return json_({ok: true, items: addItems_(body.payload || {})});
      case 'quota':
        return json_({ok: true,
                      remaining: MailApp.getRemainingDailyQuota()});
      case 'mail':
        mail_(body.payload || {});
        return json_({ok: true});
      default:
        return json_({ok: false, error: 'unknown op: ' + body.op});
    }
  } catch (err) {
    return json_({ok: false, error: String(err)});
  }
}

function secretOk_(given) {
  // Secret.gs when printit deployed this; a Script Property when it was set
  // up by hand. Either is fine, and neither being present means closed.
  var want = null;
  try {
    want = PRINTIT_SECRET_VALUE;
  } catch (e) {
    want = null;
  }
  if (!want) {
    want = PropertiesService.getScriptProperties()
        .getProperty(SECRET_PROPERTY);
  }
  if (!want) {
    return false;   // unconfigured is closed, not open
  }
  if (!given || given.length !== want.length) {
    return false;
  }
  // Compared in full rather than short-circuiting, so the time taken does not
  // depend on how much of the secret was right.
  var same = 0;
  for (var i = 0; i < want.length; i++) {
    same |= (want.charCodeAt(i) ^ given.charCodeAt(i));
  }
  return same === 0;
}

/**
 * Every item, with the id printit needs to address it later.
 *
 * Reported rather than guessed at: only the instructor knows which section
 * header is the due notice and which is the grade advice, and a wrong guess
 * would overwrite the wrong one.
 */
/**
 * Who we are. The bound script is a different Drive file from the form it
 * drives, so the script id cannot be turned into a form URL -- a URL built
 * that way 404s. Report the form's own id and edit URL.
 */
function identity_() {
  var form = FormApp.getActiveForm();
  return {
    ok: true,
    version: VERSION,
    form: form.getTitle(),
    formId: form.getId(),
    editUrl: form.getEditUrl(),
    liveUrl: form.getPublishedUrl()
  };
}


/**
 * Form-level settings for a form printit just made.
 *
 * Called only by `form create`. Never by push or attach: an existing form's
 * settings are the instructor's, like its banner and its title.
 */
function configure_(payload) {
  var form = FormApp.getActiveForm();
  var did = [];
  var skipped = [];

  if (payload.requireLogin) {
    // Restricts the responder view to the owner's organization. Throws on a
    // consumer account, where Google does not offer the option at all, so a
    // failure here is reported and not fatal -- printit has other users.
    try {
      form.setRequireLogin(true);
      did.push('restricted to the organization');
    } catch (err) {
      skipped.push('could not restrict to the organization: ' + String(err));
    }
  }

  if (payload.removeDefaultQuestion) {
    // A new Google Form ships with one empty multiple-choice question called
    // "Untitled Question". Removed only while it still looks untouched: the
    // stock title, no help text, and no real choices. Anything the
    // instructor has edited fails one of those and is left alone.
    var keep = payload.keep || {};
    var ours = {};
    Object.keys(keep).forEach(function (k) { ours[String(keep[k])] = true; });

    form.getItems().forEach(function (item) {
      if (ours[String(item.getId())]) { return; }
      if (item.getTitle() !== 'Untitled Question') { return; }

      // Past this point it is titled like the placeholder, so anything that
      // stops the removal gets said out loud. A guard that declines in
      // silence is indistinguishable from one that never ran.
      var why = null;
      if (item.getHelpText()) {
        why = 'it has help text';
      } else if (item.getType() !== FormApp.ItemType.MULTIPLE_CHOICE) {
        why = 'it is a ' + item.getType();
      } else {
        // Google's placeholder carries one choice, and it is not blank --
        // it reads "Option 1". Requiring blank kept the very item this
        // exists to delete.
        var values = item.asMultipleChoiceItem().getChoices()
            .map(function (c) { return c.getValue(); });
        var stock = values.every(function (v) {
          return !v || /^Option \d+$/.test(v);
        });
        if (!stock) {
          why = 'its choices have been edited: ' + values.join(', ');
        }
      }

      if (why) {
        skipped.push('kept "Untitled Question" (id ' + item.getId() +
                     ') because ' + why);
        return;
      }
      form.deleteItem(item);
      did.push('removed the default "Untitled Question"');
    });
  }

  var out = identity_();
  out.did = did;
  out.skipped = skipped;
  return out;
}


/**
 * Every response the form holds, as plainly as possible.
 *
 * No scoping and no deduplication: a form accumulates responses all term,
 * and which of them belong to a given assessment is decided in printit,
 * from the confirmation answer. Doing it here would put a rule in the one
 * place with no tests.
 *
 * Answers are keyed by ITEM ID, never by position. A checkbox answers with
 * an array, a text item with a string; both are passed through as they come.
 */
function responses_() {
  return FormApp.getActiveForm().getResponses().map(function (r) {
    var answers = {};
    r.getItemResponses().forEach(function (ir) {
      answers[String(ir.getItem().getId())] = ir.getResponse();
    });
    return {
      timestamp: r.getTimestamp().toISOString(),
      email: r.getRespondentEmail(),
      answers: answers
    };
  });
}


function describe_() {
  return FormApp.getActiveForm().getItems().map(function (item) {
    var out = {
      id: String(item.getId()),
      type: String(item.getType()),
      title: item.getTitle(),
      help: item.getHelpText()
    };
    // Choices too, because a push rewrites a checkbox's options and not its
    // title -- without these a diff has nothing to compare and ends up
    // holding a title against an option, which always looks like a change.
    if (item.getType() === FormApp.ItemType.CHECKBOX) {
      out.choices = item.asCheckboxItem().getChoices()
        .map(function (c) { return c.getValue(); });
    }
    return out;
  });
}

function byId_(form, id) {
  var item = form.getItemById(Number(id));
  if (!item) {
    throw new Error('no item with id ' + id + '. If it was deleted, run ' +
                    '`checkit-printit form map` again.');
  }
  return item;
}

/**
 * Apply one week's wording. Returns what changed, so a push that silently did
 * nothing is visible.
 */
function push_(payload) {
  var form = FormApp.getActiveForm();
  var ids = payload.items || {};
  var changed = [];

  if (ids.selecting_for) {
    byId_(form, ids.selecting_for).setHelpText(payload.selecting_for);
    changed.push('selecting_for');
  }
  if (ids.due_notice) {
    byId_(form, ids.due_notice).setHelpText(payload.due_notice);
    changed.push('due_notice');
  }
  if (ids.confirm_date) {
    byId_(form, ids.confirm_date).asCheckboxItem()
        .setChoiceValues([payload.confirm_date]);
    changed.push('confirm_date');
  }
  if (ids.choose_skills) {
    var question = byId_(form, ids.choose_skills).asCheckboxItem();
    question.setTitle(payload.question_title);
    if (payload.question_help) {
      question.setHelpText(payload.question_help);
    }
    question.setChoiceValues(payload.choices);
    question.setValidation(validation_(payload.validation));
    changed.push('choose_skills');
  }
  return changed;
}

/**
 * The three limiter modes, plus the state where nothing is open yet.
 *
 * With no skills available the form is made unsubmittable by requiring more
 * selections than exist -- a trick inherited deliberately, so a student who
 * opens the form early cannot submit an empty choice that later looks like a
 * real one.
 */
function validation_(spec) {
  spec = spec || {};
  var builder = FormApp.createCheckboxValidation();
  var count = Number(spec.count || 0);

  if (spec.mode === 'none') {
    return builder.setHelpText('No skills are available yet.')
        .requireSelectAtLeast(100).build();
  }
  if (!count) {
    return builder.setHelpText('You may choose any amount of skills.')
        .requireSelectAtLeast(1).build();
  }
  if (spec.mode === 'at least') {
    return builder.setHelpText(spec.help).requireSelectAtLeast(count).build();
  }
  if (spec.mode === 'exactly') {
    return builder.setHelpText(spec.help).requireSelectExactly(count).build();
  }
  return builder.setHelpText(spec.help).requireSelectAtMost(count).build();
}

/**
 * Create the four items printit writes to, and hand back their ids.
 *
 * For a form printit made itself, and for repairing one where an item was
 * deleted. Only what is missing is created -- an id printit already holds is
 * left alone, because recreating a question orphans every answer given to it.
 *
 * The wording set here is only a placeholder; the first push replaces it.
 */
function addItems_(payload) {
  var form = FormApp.getActiveForm();
  var have = payload.items || {};
  // Titles come from printit's boilerplate module rather than being written
  // here. A title in two places is a title that will disagree with itself.
  // The literals below are a fallback for an older printit, not a second
  // source of truth.
  var titles = payload.titles || {};
  var made = {};

  function exists(id) {
    if (!id) { return false; }
    try { return Boolean(form.getItemById(Number(id))); } catch (e) { return false; }
  }

  if (exists(have.selecting_for)) {
    made.selecting_for = String(have.selecting_for);
  } else {
    made.selecting_for = String(form.addSectionHeaderItem()
        .setTitle(titles.selecting_for || 'What am I selecting skills for?')
        .setHelpText('(printit fills this in)').getId());
  }

  if (exists(have.confirm_date)) {
    made.confirm_date = String(have.confirm_date);
  } else {
    made.confirm_date = String(form.addCheckboxItem()
        .setTitle(titles.confirm_date || 'Confirm Skill Checkpoint Date')
        .setRequired(true)
        .setChoiceValues(['(printit fills this in)']).getId());
  }

  if (exists(have.due_notice)) {
    made.due_notice = String(have.due_notice);
  } else {
    made.due_notice = String(form.addSectionHeaderItem()
        .setTitle(titles.due_notice || 'When is this form due?')
        .setHelpText('(printit fills this in)').getId());
  }

  if (exists(have.choose_skills)) {
    made.choose_skills = String(have.choose_skills);
  } else {
    made.choose_skills = String(form.addCheckboxItem()
        .setTitle(titles.choose_skills || 'Choose Skills')
        .setRequired(true)
        .setChoiceValues(['(printit fills this in)']).getId());
  }

  return made;
}

/**
 * One email to one student, sent as the script's owner (DESIGN 21).
 *
 * Everything is composed by printit -- the address, the subject, the
 * body, the attachment -- for the same reason the form's wording is:
 * one copy of a rule, in the place with tests. This only sends.
 *
 * MailApp, not GmailApp: it asks only to send mail as the owner, where
 * GmailApp asks to read and delete all of it.
 */
function mail_(payload) {
  if (!payload.to || !payload.subject) {
    throw new Error('an email needs an address and a subject');
  }
  var attachments = (payload.attachments || []).map(function (a) {
    return Utilities.newBlob(Utilities.base64Decode(a.data),
                             a.type || 'application/pdf', a.name);
  });
  MailApp.sendEmail({
    to: String(payload.to),
    subject: String(payload.subject),
    body: String(payload.body || ''),
    attachments: attachments
  });
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
      .setMimeType(ContentService.MimeType.JSON);
}
