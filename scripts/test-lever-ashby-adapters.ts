import http from 'http';
import fs from 'fs';
import path from 'path';
import { AddressInfo } from 'net';
import { prisma } from '../lib/prisma';
import {
  openAndPrefillApplication,
  platformAdapterRegistry,
  browserSessionManager,
} from '../services/browserAutomation';

const createdJobIds: string[] = [];
const createdAppIds: string[] = [];
let createdProfileId: string | null = null;

function startLeverAndAshbyTestServer(): Promise<{
  server: http.Server;
  baseUrl: string;
}> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];

      if (reqPath === '/lever-apply') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <!DOCTYPE html>
          <html>
            <head><title>Job Application — Orbit AI (Lever)</title></head>
            <body>
              <div class="posting-page">
                <form class="application-form" action="https://jobs.lever.co/orbitai/apply" method="post" onsubmit="event.preventDefault(); window.__leverSubmitted = true;">
                  <div class="application-question">
                    <label class="application-label" for="resume-upload-input">Resume/CV ✱</label>
                    <input id="resume-upload-input" type="file" name="resume" style="display:none" accept=".pdf,.doc,.docx" />
                  </div>

                  <div class="application-question">
                    <label class="application-label" for="lever_name">Full name ✱</label>
                    <input id="lever_name" type="text" name="name" required />
                  </div>

                  <div class="application-question">
                    <label class="application-label" for="lever_email">Email ✱</label>
                    <input id="lever_email" type="email" name="email" required />
                  </div>

                  <div class="application-question">
                    <label class="application-label" for="lever_phone">Phone</label>
                    <input id="lever_phone" type="tel" name="phone" />
                  </div>

                  <div class="application-question">
                    <label class="application-label" for="lever_org">Current company</label>
                    <input id="lever_org" type="text" name="org" />
                  </div>

                  <div class="application-question">
                    <label class="application-label" for="lever_location">Current location</label>
                    <input id="lever_location" type="text" name="location" />
                  </div>

                  <div class="application-question">
                    <label class="application-label" for="lever_linkedin">LinkedIn URL</label>
                    <input id="lever_linkedin" type="url" name="urls[LinkedIn]" />
                  </div>

                  <div class="application-question">
                    <label class="application-label" for="lever_github">GitHub URL</label>
                    <input id="lever_github" type="url" name="urls[GitHub]" />
                  </div>

                  <div class="application-question">
                    <label class="application-label" for="lever_comments">Additional information</label>
                    <textarea id="lever_comments" name="comments"></textarea>
                  </div>

                  <div class="application-question">
                    <label class="application-label" for="lever_unknown_q">Describe a custom hackathon project not on your CV</label>
                    <textarea id="lever_unknown_q" name="cards[0][field0]"></textarea>
                  </div>

                  <div class="application-question">
                    <label class="application-label" for="lever_auth">Are you legally authorized to work in the United Kingdom without sponsorship?</label>
                    <input id="lever_auth" type="text" name="cards[1][field0]" />
                  </div>

                  <div class="application-question">
                    <label class="application-label" for="lever_salary">What is your expected annual salary?</label>
                    <input id="lever_salary" type="text" name="cards[2][field0]" />
                  </div>

                  <div class="application-question">
                    <label class="application-label" for="lever_eeo_gender">Gender (Equal Employment Opportunity)</label>
                    <select id="lever_eeo_gender" name="eeo[gender]">
                      <option value="">Select...</option>
                      <option value="male">Male</option>
                      <option value="female">Female</option>
                      <option value="decline">Decline to self-identify</option>
                    </select>
                  </div>

                  <button id="btn-submit" type="submit" class="template-btn-submit">Submit application</button>
                </form>
              </div>
            </body>
          </html>
        `);
        return;
      }

      if (reqPath === '/ashby-apply') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <!DOCTYPE html>
          <html>
            <head><title>Job Application — Nova Labs (Ashby)</title></head>
            <body>
              <div class="ashby-application-form-container">
                <form class="ashby-application-form" action="https://jobs.ashbyhq.com/novalabs/apply" method="post" onsubmit="event.preventDefault(); window.__ashbySubmitted = true;">
                  <div class="ashby-application-form-field-entry">
                    <label for="_systemfield_name">Name</label>
                    <input id="_systemfield_name" name="_systemfield_name" type="text" required />
                  </div>

                  <div class="ashby-application-form-field-entry">
                    <label for="_systemfield_email">Email</label>
                    <input id="_systemfield_email" name="_systemfield_email" type="email" required />
                  </div>

                  <div class="ashby-application-form-field-entry">
                    <label for="_systemfield_phone">Phone Number</label>
                    <input id="_systemfield_phone" name="_systemfield_phone" type="tel" />
                  </div>

                  <div class="ashby-application-form-field-entry">
                    <label for="_systemfield_resume">Resume</label>
                    <input id="_systemfield_resume" name="_systemfield_resume" type="file" style="display:none" accept=".pdf" />
                  </div>

                  <div class="ashby-application-form-field-entry">
                    <label for="ashby_linkedin">LinkedIn Profile URL</label>
                    <input id="ashby_linkedin" name="question_linkedin" type="url" />
                  </div>

                  <div class="ashby-application-form-field-entry">
                    <label for="ashby_portfolio">Portfolio Website</label>
                    <input id="ashby_portfolio" name="question_portfolio" type="url" />
                  </div>

                  <div class="ashby-application-form-field-entry">
                    <label for="ashby_cover_letter">Cover Letter / Note to Hiring Team</label>
                    <textarea id="ashby_cover_letter" name="question_cover_letter"></textarea>
                  </div>

                  <div class="ashby-application-form-field-entry">
                    <label for="ashby_location_combo">Location (Autocomplete)</label>
                    <input id="ashby_location_combo" name="_systemfield_location" type="text" role="combobox" aria-autocomplete="list" />
                  </div>

                  <div class="ashby-application-form-field-entry">
                    <label>Are you open to relocation? (Segmented Widget)</label>
                    <div id="ashby_relocation_rg" role="radiogroup" aria-label="Are you open to relocation?">
                      <button type="button">Yes</button>
                      <button type="button">No</button>
                    </div>
                  </div>

                  <div class="ashby-application-form-field-entry">
                    <label for="ashby_auth">Do you require visa sponsorship now or in the future?</label>
                    <input id="ashby_auth" name="question_visa_sponsorship" type="text" />
                  </div>

                  <div class="ashby-application-form-field-entry">
                    <label for="ashby_salary">Desired compensation / salary expectations</label>
                    <input id="ashby_salary" name="question_salary" type="text" />
                  </div>

                  <div class="ashby-application-form-field-entry">
                    <label for="ashby_veteran">Veteran Status (EEO)</label>
                    <select id="ashby_veteran" name="eeo_veteran_status">
                      <option value="">Select...</option>
                      <option value="no">I am not a protected veteran</option>
                      <option value="decline">Decline to answer</option>
                    </select>
                  </div>

                  <button type="submit" class="ashby-application-form-submit">Submit Application</button>
                </form>
              </div>
            </body>
          </html>
        `);
        return;
      }

      res.writeHead(404);
      res.end('Not Found');
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
      });
    });
  });
}

async function createTestApplicationWithDocs(
  profileId: string,
  title: string,
  company: string,
  url: string,
  prefix: string
) {
  const job = await prisma.job.create({
    data: {
      title,
      company,
      description: `Authorized local test posting for ${company}.`,
      url,
      applicationUrl: url,
      location: 'Remote',
    },
  });
  createdJobIds.push(job.id);

  const app = await prisma.application.create({
    data: {
      jobId: job.id,
      profileId,
      status: 'APPROVED',
    },
  });
  createdAppIds.push(app.id);

  const docDir = path.join(process.cwd(), 'storage', 'generated_documents', app.id);
  fs.mkdirSync(docDir, { recursive: true });
  const resumeRel = `storage/generated_documents/${app.id}/${prefix}_Tailored_CV.pdf`;
  const clRel = `storage/generated_documents/${app.id}/${prefix}_Cover_Letter.pdf`;
  fs.writeFileSync(path.join(process.cwd(), resumeRel), '%PDF-1.4\n%TestResume\n');
  fs.writeFileSync(path.join(process.cwd(), clRel), '%PDF-1.4\n%TestCoverLetter\n');

  await prisma.generatedDocument.createMany({
    data: [
      {
        applicationId: app.id,
        documentType: 'TAILORED_RESUME',
        filePath: resumeRel,
        originalFilename: `${prefix}_Tailored_CV.pdf`,
        mimeType: 'application/pdf',
        content: '# Tailored CV',
      },
      {
        applicationId: app.id,
        documentType: 'COVER_LETTER',
        filePath: clRel,
        originalFilename: `${prefix}_Cover_Letter.pdf`,
        mimeType: 'application/pdf',
        content: `Dear ${company} Hiring Team,\n\nI am writing to express strong interest in the ${title} role based on my verified AI engineering experience.`,
      },
    ],
  });

  return app;
}

async function runLeverAndAshbyTests() {
  console.log('\n================================================================');
  console.log(' JOBPILOT AI — LEVER & ASHBY ADAPTER TEST SUITE                 ');
  console.log('================================================================\n');

  const { server, baseUrl } = await startLeverAndAshbyTestServer();

  try {
    // -----------------------------------------------------------------
    // TEST 1: Independent URL Resolution & Adapter Separation
    // -----------------------------------------------------------------
    console.log('[TEST 1] Verifying separate LeverAdapter & AshbyAdapter URL resolution...');
    const leverResolved = platformAdapterRegistry.resolveByUrl(
      'https://jobs.lever.co/orbitai/role-123'
    );
    const ashbyResolved = platformAdapterRegistry.resolveByUrl(
      'https://jobs.ashbyhq.com/novalabs/role-456'
    );
    const ghResolved = platformAdapterRegistry.resolveByUrl(
      'https://boards.greenhouse.io/acme/jobs/789'
    );

    if (leverResolved.metadata.id !== 'lever' || !leverResolved.metadata.isFillingImplemented) {
      throw new Error('LeverAdapter not active in platformAdapterRegistry.');
    }
    if (ashbyResolved.metadata.id !== 'ashby' || !ashbyResolved.metadata.isFillingImplemented) {
      throw new Error('AshbyAdapter not active in platformAdapterRegistry.');
    }
    if (ghResolved.metadata.id !== 'greenhouse' || !ghResolved.metadata.isFillingImplemented) {
      throw new Error('GreenhouseAdapter regression detected.');
    }
    console.log('  ✓ Separate adapters resolved for Greenhouse, Lever, and Ashby.');

    // Load or seed primary verified profile
    let profile = await prisma.candidateProfile.findFirst();
    if (!profile) {
      profile = await prisma.candidateProfile.create({
        data: {
          fullName: 'Ada Lovelace',
          email: `ada-${Date.now()}@jobpilot.test`,
          phone: '+2348000000001',
          country: 'Nigeria',
          city: 'Lagos',
          linkedInUrl: 'https://linkedin.com/in/ada-test',
          portfolioUrl: 'https://github.com/ada-test',
        },
      });
      createdProfileId = profile.id;
    }

    // -----------------------------------------------------------------
    // TEST 2: Lever Adapter Independent Test
    // -----------------------------------------------------------------
    console.log('\n[TEST 2] Testing LeverAdapter on controlled Lever form...');
    const leverApp = await createTestApplicationWithDocs(
      profile.id,
      'AI Systems Engineer',
      'Orbit AI',
      `${baseUrl}/lever-apply`,
      'Lever'
    );

    const leverResult = await openAndPrefillApplication({
      applicationId: leverApp.id,
      targetUrl: `${baseUrl}/lever-apply`,
      explicitUserAction: true,
      allowControlledTestPages: true,
      sessionConfig: { headless: true, keepOpen: true },
    });

    if (
      !leverResult.success ||
      leverResult.platform !== 'lever' ||
      leverResult.status !== 'PREFILLED_FOR_REVIEW'
    ) {
      throw new Error(
        `Lever prefill failed: platform=${leverResult.platform}, status=${leverResult.status}, error=${leverResult.error}`
      );
    }

    const leverSession = browserSessionManager.getSession(leverResult.sessionId);
    if (!leverSession || !leverResult.browserKeptOpen) {
      throw new Error('Expected Lever Playwright session to stay open for human review.');
    }

    const leverDom = (await leverSession.page.evaluate(`
      (() => ({
        name: document.getElementById('lever_name').value,
        email: document.getElementById('lever_email').value,
        comments: document.getElementById('lever_comments').value,
        unknownQ: document.getElementById('lever_unknown_q').value,
        auth: document.getElementById('lever_auth').value,
        salary: document.getElementById('lever_salary').value,
        eeoGender: document.getElementById('lever_eeo_gender').value,
        resumeFiles: document.getElementById('resume-upload-input').files.length,
        wasSubmitted: Boolean(window.__leverSubmitted),
      }))()
    `)) as Record<string, unknown>;

    if (leverDom.name !== (profile.fullName || '').trim() || leverDom.email !== (profile.email || '').trim()) {
      throw new Error(`Lever core fields mismatch: ${JSON.stringify(leverDom)}`);
    }
    if (!String(leverDom.comments || '').includes('Orbit AI Hiring Team')) {
      throw new Error(`Lever additional comments/cover letter not filled: ${String(leverDom.comments)}`);
    }
    if (leverDom.resumeFiles !== 1 || leverResult.documentUploadStatus.resume.status !== 'UPLOADED') {
      throw new Error(`Expected Lever resume upload UPLOADED with 1 file, got ${JSON.stringify(leverDom)}`);
    }
    if (leverDom.unknownQ !== '' || leverDom.auth !== '' || leverDom.salary !== '' || leverDom.eeoGender !== '') {
      throw new Error(`SECURITY VIOLATION on Lever form: sensitive/unknown field filled: ${JSON.stringify(leverDom)}`);
    }
    if (leverDom.wasSubmitted !== false) {
      throw new Error('SECURITY VIOLATION on Lever form: #btn-submit was triggered!');
    }
    if (leverResult.attentionFields.length < 4) {
      throw new Error(`Expected >= 4 Lever attentionFields (unknown + auth + salary + eeo), got ${leverResult.attentionFields.length}`);
    }

    await browserSessionManager.closeSession(leverResult.sessionId);
    console.log(
      `  ✓ Lever pre-filled ${leverResult.filledFields.length} fields (${leverResult.filledFields.map((f) => f.category).join(', ')}), attached Resume PDF, flagged ${leverResult.attentionFields.length} attention fields, never submitted.`
    );

    // -----------------------------------------------------------------
    // TEST 3: Ashby Adapter Independent Test
    // -----------------------------------------------------------------
    console.log('\n[TEST 3] Testing AshbyAdapter on controlled Ashby React-style form...');
    const ashbyApp = await createTestApplicationWithDocs(
      profile.id,
      'AI Agent Engineer',
      'Nova Labs',
      `${baseUrl}/ashby-apply`,
      'Ashby'
    );

    const ashbyResult = await openAndPrefillApplication({
      applicationId: ashbyApp.id,
      targetUrl: `${baseUrl}/ashby-apply`,
      explicitUserAction: true,
      allowControlledTestPages: true,
      sessionConfig: { headless: true, keepOpen: true },
    });

    if (
      !ashbyResult.success ||
      ashbyResult.platform !== 'ashby' ||
      ashbyResult.status !== 'PREFILLED_FOR_REVIEW'
    ) {
      throw new Error(
        `Ashby prefill failed: platform=${ashbyResult.platform}, status=${ashbyResult.status}, error=${ashbyResult.error}`
      );
    }

    const ashbySession = browserSessionManager.getSession(ashbyResult.sessionId);
    if (!ashbySession || !ashbyResult.browserKeptOpen) {
      throw new Error('Expected Ashby Playwright session to stay open for human review.');
    }

    const ashbyDom = (await ashbySession.page.evaluate(`
      (() => ({
        name: document.getElementById('_systemfield_name').value,
        email: document.getElementById('_systemfield_email').value,
        coverLetter: document.getElementById('ashby_cover_letter').value,
        comboVal: document.getElementById('ashby_location_combo').value,
        auth: document.getElementById('ashby_auth').value,
        salary: document.getElementById('ashby_salary').value,
        veteran: document.getElementById('ashby_veteran').value,
        resumeFiles: document.getElementById('_systemfield_resume').files.length,
        wasSubmitted: Boolean(window.__ashbySubmitted),
      }))()
    `)) as Record<string, unknown>;

    if (ashbyDom.name !== (profile.fullName || '').trim() || ashbyDom.email !== (profile.email || '').trim()) {
      throw new Error(`Ashby _systemfield_ core fields mismatch: ${JSON.stringify(ashbyDom)}`);
    }
    if (!String(ashbyDom.coverLetter || '').includes('Nova Labs Hiring Team')) {
      throw new Error(`Ashby cover letter not filled: ${String(ashbyDom.coverLetter)}`);
    }
    if (ashbyDom.resumeFiles !== 1 || ashbyResult.documentUploadStatus.resume.status !== 'UPLOADED') {
      throw new Error(`Expected Ashby _systemfield_resume UPLOADED with 1 file, got ${JSON.stringify(ashbyDom)}`);
    }
    if (ashbyDom.comboVal !== '' || ashbyDom.auth !== '' || ashbyDom.salary !== '' || ashbyDom.veteran !== '') {
      throw new Error(`SECURITY VIOLATION on Ashby form: widget/sensitive field modified: ${JSON.stringify(ashbyDom)}`);
    }
    if (ashbyDom.wasSubmitted !== false) {
      throw new Error('SECURITY VIOLATION on Ashby form: submit button was triggered!');
    }
    if (ashbyResult.unsupportedFields.length < 2) {
      throw new Error(
        `Expected >= 2 Ashby unsupportedFields (combobox + radiogroup), got ${ashbyResult.unsupportedFields.length}`
      );
    }
    if (ashbyResult.attentionFields.length < 3) {
      throw new Error(
        `Expected >= 3 Ashby attentionFields (auth + salary + veteran), got ${ashbyResult.attentionFields.length}`
      );
    }

    await browserSessionManager.closeSession(ashbyResult.sessionId);
    console.log(
      `  ✓ Ashby pre-filled ${ashbyResult.filledFields.length} fields (${ashbyResult.filledFields.map((f) => f.category).join(', ')}), attached _systemfield_resume PDF, flagged ${ashbyResult.unsupportedFields.length} unsupported widgets + ${ashbyResult.attentionFields.length} attention fields, never submitted.`
    );

    console.log('\n================================================================');
    console.log(' ALL LEVER & ASHBY ADAPTER TESTS PASSED (3/3)                  ');
    console.log('================================================================\n');
  } catch (err) {
    console.error('\n❌ LEVER & ASHBY TEST FAILED:', err);
    throw err;
  } finally {
    await browserSessionManager.closeAllSessions().catch(() => {});
    server.close();
    console.log('Cleaning up Lever & Ashby test data...');
    try {
      for (const appId of createdAppIds) {
        const dir = path.join(process.cwd(), 'storage', 'generated_documents', appId);
        if (fs.existsSync(dir)) {
          fs.rmSync(dir, { recursive: true, force: true });
        }
        await prisma.generatedDocument.deleteMany({ where: { applicationId: appId } });
        await prisma.activityLog.deleteMany({
          where: { entityType: 'Application', entityId: appId },
        });
        await prisma.application.delete({ where: { id: appId } }).catch(() => {});
      }
      for (const jobId of createdJobIds) {
        await prisma.job.delete({ where: { id: jobId } }).catch(() => {});
      }
      if (createdProfileId) {
        await prisma.candidateProfile.delete({ where: { id: createdProfileId } }).catch(() => {});
      }
      console.log('Cleanup completed successfully.');
    } catch (cleanupErr) {
      console.error('Error during cleanup:', cleanupErr);
    }
    await prisma.$disconnect();
  }
}

runLeverAndAshbyTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
