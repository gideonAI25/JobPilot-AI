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

let createdJobId: string | null = null;
let createdAppId: string | null = null;
let createdProfileId: string | null = null;

function startGreenhouseTestServer(): Promise<{
  server: http.Server;
  baseUrl: string;
}> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];

      if (reqPath === '/greenhouse-apply') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <!DOCTYPE html>
          <html>
            <head><title>Job Application — Acme AI (Greenhouse)</title></head>
            <body>
              <div id="main">
                <h1>Apply for AI Automation Engineer at Acme AI</h1>
                <form id="application_form" action="https://boards.greenhouse.io/acme/jobs/12345" method="post" onsubmit="event.preventDefault(); window.__ghSubmitted = true;">
                  <div class="field">
                    <label for="first_name">First Name <span class="asterisk">*</span></label>
                    <input type="text" id="first_name" name="job_application[first_name]" required />
                  </div>

                  <div class="field">
                    <label for="last_name">Last Name <span class="asterisk">*</span></label>
                    <input type="text" id="last_name" name="job_application[last_name]" required />
                  </div>

                  <div class="field">
                    <label for="email">Email <span class="asterisk">*</span></label>
                    <input type="email" id="email" name="job_application[email]" required />
                  </div>

                  <div class="field">
                    <label for="phone">Phone</label>
                    <input type="tel" id="phone" name="job_application[phone]" />
                  </div>

                  <fieldset id="resume_fieldset">
                    <legend>Resume/CV <span class="asterisk">*</span></legend>
                    <input type="file" id="resume" name="job_application[resume]" style="display:none" accept=".pdf,.doc,.docx" />
                  </fieldset>

                  <fieldset id="cover_letter_fieldset">
                    <legend>Cover Letter</legend>
                    <input type="file" id="cover_letter" name="job_application[cover_letter]" style="display:none" accept=".pdf,.doc,.docx" />
                  </fieldset>

                  <div class="field">
                    <label for="job_application_answers_attributes_0_text_value">LinkedIn Profile</label>
                    <input type="text" id="job_application_answers_attributes_0_text_value" name="job_application[answers_attributes][0][text_value]" />
                  </div>

                  <div class="field">
                    <label for="job_application_answers_attributes_1_text_value">Portfolio / GitHub Website</label>
                    <input type="url" id="job_application_answers_attributes_1_text_value" name="job_application[answers_attributes][1][text_value]" />
                  </div>

                  <div class="field">
                    <label for="job_application_answers_attributes_2_text_value">Relevant work history</label>
                    <textarea id="job_application_answers_attributes_2_text_value" name="job_application[answers_attributes][2][text_value]"></textarea>
                  </div>

                  <div class="field">
                    <label for="job_application_answers_attributes_3_text_value">Are you legally authorized to work in the United States?</label>
                    <input type="text" id="job_application_answers_attributes_3_text_value" name="job_application[answers_attributes][3][text_value]" />
                  </div>

                  <div class="field">
                    <label for="job_application_answers_attributes_4_text_value">What are your salary expectations?</label>
                    <input type="text" id="job_application_answers_attributes_4_text_value" name="job_application[answers_attributes][4][text_value]" />
                  </div>

                  <div class="field">
                    <label>How did you hear about this opportunity?</label>
                    <div class="select2-container" role="combobox" aria-label="How did you hear about this opportunity?">Select...</div>
                  </div>

                  <div class="field">
                    <label for="job_application_gender">Gender</label>
                    <select id="job_application_gender" name="job_application[gender]">
                      <option value="">Please select</option>
                      <option value="1">Male</option>
                      <option value="2">Female</option>
                    </select>
                  </div>

                  <input type="submit" id="submit_app" value="Submit Application" />
                </form>
              </div>
            </body>
          </html>
        `);
        return;
      }

      res.writeHead(404);
      res.end('Not found');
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

async function runGreenhouseAdapterTests() {
  console.log('================================================================');
  console.log(' PHASE 9: GREENHOUSE APPLICATION ADAPTER END-TO-END TESTS       ');
  console.log('================================================================\n');

  const { server, baseUrl } = await startGreenhouseTestServer();

  try {
    // -----------------------------------------------------------------
    // TEST 1: Verify Greenhouse Active & Distinct Adapter Resolution
    // -----------------------------------------------------------------
    console.log('[TEST 1] Checking Greenhouse Registry Activation & Adapter Separation...');

    const gh = platformAdapterRegistry.resolveByUrl('https://boards.greenhouse.io/acme/jobs/123');
    const lv = platformAdapterRegistry.resolveByUrl('https://jobs.lever.co/acme/456');

    if (gh.metadata.id !== 'greenhouse' || gh.metadata.isFillingImplemented !== true) {
      throw new Error('Expected Greenhouse adapter to be active (isFillingImplemented: true).');
    }
    if (lv.metadata.id !== 'lever' || lv === gh) {
      throw new Error('Expected Lever URL to resolve to a distinct Lever adapter.');
    }
    console.log('  ✓ Greenhouse adapter active and distinct from Lever.');

    // -----------------------------------------------------------------
    // Setup Verified Candidate Profile, Work History & Tailored Documents
    // -----------------------------------------------------------------
    let profile = await prisma.candidateProfile.findFirst({
      include: { workExperience: true },
    });

    if (!profile) {
      profile = await prisma.candidateProfile.create({
        data: {
          fullName: 'Gideon Ndedu',
          email: 'gideon@example.com',
          phone: '+2348012345678',
          country: 'Nigeria',
          city: 'Lagos',
          linkedInUrl: 'https://linkedin.com/in/gideon-ndedu',
          portfolioUrl: 'https://github.com/gideonAI25',
          workExperience: {
            create: {
              company: 'JobPilot Labs',
              position: 'AI Automation Engineer',
              employmentType: 'full-time',
              startDate: '2024-01',
              isCurrentRole: true,
              responsibilities: JSON.stringify(['Built autonomous job discovery pipelines']),
            },
          },
        },
        include: { workExperience: true },
      });
      createdProfileId = profile.id;
    }

    const testJob = await prisma.job.create({
      data: {
        title: 'AI Automation Engineer',
        company: 'Acme AI (Greenhouse Test)',
        description: 'Authorized controlled Greenhouse test posting.',
        url: `${baseUrl}/greenhouse-apply`,
        applicationUrl: `${baseUrl}/greenhouse-apply`,
        location: 'Remote (Worldwide)',
      },
    });
    createdJobId = testJob.id;

    const testApp = await prisma.application.create({
      data: {
        jobId: testJob.id,
        profileId: profile.id,
        status: 'APPROVED',
      },
    });
    createdAppId = testApp.id;

    const docDir = path.join(process.cwd(), 'storage', 'generated_documents', testApp.id);
    fs.mkdirSync(docDir, { recursive: true });
    const resumeRel = `storage/generated_documents/${testApp.id}/Greenhouse_Tailored_CV.pdf`;
    const clRel = `storage/generated_documents/${testApp.id}/Greenhouse_Cover_Letter.pdf`;
    fs.writeFileSync(path.join(process.cwd(), resumeRel), '%PDF-1.4\n%Resume\n');
    fs.writeFileSync(path.join(process.cwd(), clRel), '%PDF-1.4\n%CoverLetter\n');

    await prisma.generatedDocument.createMany({
      data: [
        {
          applicationId: testApp.id,
          documentType: 'TAILORED_RESUME',
          filePath: resumeRel,
          originalFilename: 'Greenhouse_Tailored_CV.pdf',
          mimeType: 'application/pdf',
          content: '# Tailored Resume',
        },
        {
          applicationId: testApp.id,
          documentType: 'COVER_LETTER',
          filePath: clRel,
          originalFilename: 'Greenhouse_Cover_Letter.pdf',
          mimeType: 'application/pdf',
          content: 'Dear Acme AI Hiring Team...',
        },
      ],
    });

    // -----------------------------------------------------------------
    // TEST 2: Run Greenhouse Pre-fill Keeping Browser Open for Review
    // -----------------------------------------------------------------
    console.log('\n[TEST 2] Executing Greenhouse Open & Pre-fill on Authorized Test Form...');

    const result = await openAndPrefillApplication({
      applicationId: testApp.id,
      targetUrl: `${baseUrl}/greenhouse-apply`,
      explicitUserAction: true,
      allowControlledTestPages: true,
      sessionConfig: {
        headless: true,
        keepOpen: true, // Verify browser stays open for human review!
      },
    });

    if (!result.success || result.platform !== 'greenhouse' || result.status !== 'PREFILLED_FOR_REVIEW') {
      throw new Error(`Expected greenhouse PREFILLED_FOR_REVIEW, got platform=${result.platform}, status=${result.status}, error=${result.error}`);
    }

    if (!result.browserKeptOpen) {
      throw new Error('Expected browserKeptOpen === true so candidate can review and submit manually.');
    }

    const activeSession = browserSessionManager.getSession(result.sessionId);
    if (!activeSession) {
      throw new Error('Expected active Playwright session to stay open in BrowserSessionManager.');
    }

    // Inspect live DOM state in the open browser page!
    const domCheck = await activeSession.page.evaluate(`
      (() => ({
        firstName: document.getElementById('first_name').value,
        lastName: document.getElementById('last_name').value,
        email: document.getElementById('email').value,
        linkedIn: document.getElementById('job_application_answers_attributes_0_text_value').value,
        workHistory: document.getElementById('job_application_answers_attributes_2_text_value').value,
        authField: document.getElementById('job_application_answers_attributes_3_text_value').value,
        salaryField: document.getElementById('job_application_answers_attributes_4_text_value').value,
        genderVal: document.getElementById('job_application_gender').value,
        resumeFiles: document.getElementById('resume').files.length,
        coverLetterFiles: document.getElementById('cover_letter').files.length,
        wasSubmitted: Boolean(window.__ghSubmitted),
      }))()
    `) as any;

    if (!domCheck.firstName || !domCheck.lastName || !domCheck.email) {
      throw new Error(`Core Greenhouse identity fields not filled: ${JSON.stringify(domCheck)}`);
    }
    if (domCheck.resumeFiles !== 1 || domCheck.coverLetterFiles !== 1) {
      throw new Error(`Expected both Resume & Cover Letter file inputs attached, got resume=${domCheck.resumeFiles}, cover=${domCheck.coverLetterFiles}`);
    }
    if (domCheck.authField !== '' || domCheck.salaryField !== '' || domCheck.genderVal !== '') {
      throw new Error(`SECURITY VIOLATION: Sensitive field was filled automatically! ${JSON.stringify(domCheck)}`);
    }
    if (domCheck.wasSubmitted !== false) {
      throw new Error('SECURITY VIOLATION: Application form submit button was clicked!');
    }

    // Verify 4 structured summary buckets
    if (result.documentUploadStatus.resume.status !== 'UPLOADED') {
      throw new Error(`Expected resume upload status UPLOADED, got ${result.documentUploadStatus.resume.status}`);
    }
    if (result.documentUploadStatus.coverLetter.status !== 'UPLOADED') {
      throw new Error(`Expected coverLetter upload status UPLOADED, got ${result.documentUploadStatus.coverLetter.status}`);
    }
    if (result.attentionFields.length < 3) {
      throw new Error(`Expected sensitive/uncertain fields in attentionFields, got ${result.attentionFields.length}`);
    }
    if (result.unsupportedFields.length < 1) {
      throw new Error('Expected custom .select2-container combobox widget in unsupportedFields.');
    }

    console.log(`  ✓ Greenhouse detected & pre-filled ${result.filledFields.length} fields (${result.filledFields.map((f) => f.category).join(', ')}).`);
    console.log(`  ✓ Documents attached: Resume=${result.documentUploadStatus.resume.filename}, CoverLetter=${result.documentUploadStatus.coverLetter.filename}`);
    console.log(`  ✓ Work history populated strictly from verified profile (${domCheck.workHistory.length > 0 ? 'populated' : 'empty in profile'}).`);
    console.log(`  ✓ Sensitive fields (auth/salary/gender) left blank -> Attention bucket (${result.attentionFields.length} items).`);
    console.log(`  ✓ Custom Select2 combobox surfaced in Unsupported bucket (${result.unsupportedFields.length} item).`);
    console.log('  ✓ Form NOT submitted; browser remained open for human review.');

    await browserSessionManager.closeSession(result.sessionId);

    console.log('\n================================================================');
    console.log(' ALL GREENHOUSE ADAPTER TESTS PASSED (2/2)                      ');
    console.log('================================================================\n');
  } catch (err) {
    console.error('\n❌ GREENHOUSE ADAPTER TEST FAILED:', err);
    throw err;
  } finally {
    await browserSessionManager.closeAllSessions().catch(() => {});
    server.close();
    console.log('Cleaning up Greenhouse test data...');
    try {
      if (createdAppId) {
        const dir = path.join(process.cwd(), 'storage', 'generated_documents', createdAppId);
        if (fs.existsSync(dir)) {
          fs.rmSync(dir, { recursive: true, force: true });
        }
        await prisma.generatedDocument.deleteMany({ where: { applicationId: createdAppId } });
        await prisma.activityLog.deleteMany({
          where: { entityType: 'Application', entityId: createdAppId },
        });
        await prisma.application.delete({ where: { id: createdAppId } }).catch(() => {});
      }
      if (createdJobId) {
        await prisma.job.delete({ where: { id: createdJobId } }).catch(() => {});
      }
      if (createdProfileId) {
        await prisma.candidateProfile.delete({ where: { id: createdProfileId } }).catch(() => {});
      }
      console.log('Cleanup completed successfully.');
    } catch (cleanupErr) {
      console.error('Error during Greenhouse cleanup:', cleanupErr);
    }
    await prisma.$disconnect();
  }
}

runGreenhouseAdapterTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
