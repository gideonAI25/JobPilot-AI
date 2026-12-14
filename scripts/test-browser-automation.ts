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
let createdDummyPdfPath: string | null = null;

function startControlledTestServer(): Promise<{
  server: http.Server;
  baseUrl: string;
}> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];

      if (reqPath === '/apply') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <!DOCTYPE html>
          <html>
            <head><title>Controlled Job Application Test Form</title></head>
            <body>
              <h1>Apply for AI Automation Engineer</h1>
              <form id="app-form" onsubmit="event.preventDefault(); window.__wasSubmitted = true;">
                <label for="full_name">Full Name</label>
                <input id="full_name" name="full_name" type="text" required />

                <label for="email">Email Address</label>
                <input id="email" name="email" type="email" required />

                <label for="phone">Phone Number</label>
                <input id="phone" name="phone" type="tel" />

                <label for="linkedin_url">LinkedIn Profile</label>
                <input id="linkedin_url" name="linkedin_url" type="url" />

                <label for="country">Country</label>
                <select id="country" name="country">
                  <option value="">Select...</option>
                  <option value="NG">Nigeria</option>
                  <option value="US">United States</option>
                </select>

                <label for="resume_upload">Resume / CV (PDF)</label>
                <input id="resume_upload" name="resume" type="file" accept=".pdf" />

                <label for="cover_letter">Cover Letter</label>
                <textarea id="cover_letter" name="cover_letter"></textarea>

                <label for="unknown_q">Describe your favorite system diagram philosophy</label>
                <textarea id="unknown_q" name="unknown_q"></textarea>

                <label for="salary_expectation">Expected Salary (USD)</label>
                <input id="salary_expectation" name="salary" type="text" />

                <label for="work_auth">Are you authorized to work without visa sponsorship?</label>
                <input id="work_auth" name="visa_sponsorship" type="text" />

                <label for="gender">Gender</label>
                <select id="gender" name="gender">
                  <option value="">Prefer not to say</option>
                  <option value="M">Male</option>
                  <option value="F">Female</option>
                </select>

                <button id="submit_btn" type="submit">Submit Application</button>
              </form>
            </body>
          </html>
        `);
        return;
      }

      if (reqPath === '/captcha') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <!DOCTYPE html>
          <html>
            <head><title>Security Check</title></head>
            <body>
              <h1>Please verify you are human</h1>
              <div class="g-recaptcha" data-sitekey="test-sitekey"></div>
              <form>
                <label for="email">Email</label>
                <input id="email" type="email" />
              </form>
            </body>
          </html>
        `);
        return;
      }

      if (reqPath === '/auth') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <!DOCTYPE html>
          <html>
            <head><title>Sign In Required</title></head>
            <body>
              <h1>Sign in to continue</h1>
              <form>
                <label for="login_email">Email</label>
                <input id="login_email" type="email" />
                <label for="login_password">Password</label>
                <input id="login_password" type="password" />
              </form>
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

async function runBrowserAutomationTests() {
  console.log('================================================================');
  console.log(' PHASE 9: PLAYWRIGHT BROWSER AUTOMATION ARCHITECTURE TESTS      ');
  console.log('================================================================\n');

  const { server, baseUrl } = await startControlledTestServer();

  try {
    // -----------------------------------------------------------------
    // TEST 1: Platform Registry Detection (Greenhouse, Lever, Ashby)
    // -----------------------------------------------------------------
    console.log('[TEST 1] Verifying Platform Adapter Registry Detection...');

    const gh = platformAdapterRegistry.resolveByUrl('https://boards.greenhouse.io/acme/jobs/123');
    const lv = platformAdapterRegistry.resolveByUrl('https://jobs.lever.co/acme/abc-123');
    const ab = platformAdapterRegistry.resolveByUrl('https://jobs.ashbyhq.com/acme/xyz');
    const unk = platformAdapterRegistry.resolveByUrl('https://careers.randomcompany.io/apply');

    if (gh.metadata.id !== 'greenhouse' || gh.metadata.isFillingImplemented !== true) {
      throw new Error('Greenhouse adapter detection/flag mismatch.');
    }
    if (lv.metadata.id !== 'lever' || lv.metadata.isFillingImplemented !== true) {
      throw new Error('Lever adapter detection/flag mismatch.');
    }
    if (ab.metadata.id !== 'ashby' || ab.metadata.isFillingImplemented !== true) {
      throw new Error('Ashby adapter detection/flag mismatch.');
    }
    if (unk.metadata.id !== 'unsupported') {
      throw new Error('Unsupported URL fallback mismatch.');
    }

    console.log('  ✓ Greenhouse, Lever, and Ashby detected cleanly with filling enabled.');

    // -----------------------------------------------------------------
    // Setup Verified Candidate Profile, Test Application & Resume PDF
    // -----------------------------------------------------------------
    let profile = await prisma.candidateProfile.findFirst();
    if (!profile) {
      profile = await prisma.candidateProfile.create({
        data: {
          fullName: 'Test Candidate',
          email: `test-${Date.now()}@jobpilot.test`,
          phone: '+2348000000000',
          country: 'Nigeria',
          city: 'Lagos',
          linkedInUrl: 'https://linkedin.com/in/test-candidate',
        },
      });
      createdProfileId = profile.id;
    }

    const testJob = await prisma.job.create({
      data: {
        title: 'AI Automation Engineer',
        company: 'Controlled Test Corp',
        description: 'Controlled Playwright verification job.',
        url: `${baseUrl}/apply`,
        applicationUrl: `${baseUrl}/apply`,
        location: 'Remote',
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
    const dummyPdfRel = `storage/generated_documents/${testApp.id}/Test_CV.pdf`;
    createdDummyPdfPath = path.join(process.cwd(), dummyPdfRel);
    fs.writeFileSync(createdDummyPdfPath, '%PDF-1.4\n%Controlled Test PDF\n');

    await prisma.generatedDocument.create({
      data: {
        applicationId: testApp.id,
        documentType: 'TAILORED_RESUME',
        filePath: dummyPdfRel,
        originalFilename: 'Test_CV.pdf',
        mimeType: 'application/pdf',
        content: '# Candidate Resume',
      },
    });

    await prisma.generatedDocument.create({
      data: {
        applicationId: testApp.id,
        documentType: 'COVER_LETTER',
        filePath: dummyPdfRel,
        originalFilename: 'Test_Cover_Letter.pdf',
        mimeType: 'application/pdf',
        content: 'Dear Hiring Team, I am excited to apply with my verified TypeScript and AI workflow experience.',
      },
    });

    // -----------------------------------------------------------------
    // TEST 2: Explicit User Action Required & LinkedIn Login Guard
    // -----------------------------------------------------------------
    console.log('\n[TEST 2] Testing Explicit Action Guard & LinkedIn Login Block...');

    const implicitBlock = await openAndPrefillApplication({
      applicationId: testApp.id,
      explicitUserAction: false,
    });
    if (implicitBlock.success) {
      throw new Error('SECURITY FAILURE: Allowed browser automation without explicit user action!');
    }

    const linkedInBlock = await openAndPrefillApplication({
      applicationId: testApp.id,
      targetUrl: 'https://www.linkedin.com/login',
      explicitUserAction: true,
    });
    if (
      linkedInBlock.success ||
      linkedInBlock.status !== 'BLOCKED_LINKEDIN_AUTH' ||
      linkedInBlock.safetyCheck.blockedReason !== 'LINKEDIN_LOGIN_BLOCKED'
    ) {
      throw new Error(`Expected BLOCKED_LINKEDIN_AUTH, got ${linkedInBlock.status}`);
    }

    console.log('  ✓ Non-explicit browser launch strictly blocked.');
    console.log('  ✓ LinkedIn login URL strictly blocked before launching browser.');

    // -----------------------------------------------------------------
    // TEST 3: Controlled Application Form Recognition, Safe Filling & Hygiene
    // -----------------------------------------------------------------
    console.log('\n[TEST 3] Running Playwright on Controlled Application Page...');

    const prefillResult = await openAndPrefillApplication({
      applicationId: testApp.id,
      targetUrl: `${baseUrl}/apply`,
      explicitUserAction: true,
      allowControlledTestPages: true,
      sessionConfig: {
        headless: true,
        keepOpen: false,
      },
    });

    if (!prefillResult.success || prefillResult.status !== 'PREFILLED_FOR_REVIEW') {
      throw new Error(`Controlled pre-fill failed: ${prefillResult.status} — ${prefillResult.error}`);
    }

    if (prefillResult.neverSubmittedGuarantee !== true) {
      throw new Error('Expected neverSubmittedGuarantee === true');
    }

    const filledCategories = new Set(prefillResult.filledFields.map((f) => f.category));
    if (!filledCategories.has('email') || !filledCategories.has('resume_file') || !filledCategories.has('cover_letter_text')) {
      throw new Error(`Missing expected filled categories. Got: ${Array.from(filledCategories).join(', ')}`);
    }

    const skippedCategories = new Set(prefillResult.skippedFields.map((s) => s.category));
    if (!skippedCategories.has('sensitive_or_uncertain') || !skippedCategories.has('unknown')) {
      throw new Error(`Expected sensitive/uncertain & unknown fields to be skipped. Got: ${Array.from(skippedCategories).join(', ')}`);
    }

    if (browserSessionManager.getActiveSessionCount() !== 0) {
      throw new Error('Browser session was not cleaned up after closing!');
    }

    // Verify ActivityLog recorded without leaking PII email
    const auditLog = await prisma.activityLog.findFirst({
      where: { entityType: 'Application', entityId: testApp.id, action: 'BROWSER_PREFILL_EXECUTED' },
      orderBy: { createdAt: 'desc' },
    });
    if (!auditLog) {
      throw new Error('Missing BROWSER_PREFILL_EXECUTED audit log.');
    }
    if (profile.email && auditLog.details?.includes(profile.email)) {
      throw new Error('SECURITY FAILURE: Candidate email PII leaked into ActivityLog!');
    }

    console.log(`  ✓ Recognized ${prefillResult.recognizedFieldsCount} fields.`);
    console.log(`  ✓ Safely filled ${prefillResult.filledFields.length} verified field(s): ${prefillResult.filledFields.map((f) => f.category).join(', ')}`);
    console.log(`  ✓ Safely skipped ${prefillResult.skippedFields.length} uncertain/sensitive/unknown field(s)`);
    console.log('  ✓ Submit button excluded; ephemeral browser session cleaned up cleanly.');

    // -----------------------------------------------------------------
    // TEST 4: CAPTCHA & Auth Wall Detection Stops Automation
    // -----------------------------------------------------------------
    console.log('\n[TEST 4] Testing Live CAPTCHA & Auth Wall Detection...');

    const captchaResult = await openAndPrefillApplication({
      applicationId: testApp.id,
      targetUrl: `${baseUrl}/captcha`,
      explicitUserAction: true,
      allowControlledTestPages: true,
      sessionConfig: { headless: true, keepOpen: false },
    });
    if (captchaResult.success || captchaResult.status !== 'BLOCKED_CAPTCHA' || captchaResult.filledFields.length !== 0) {
      throw new Error(`Expected BLOCKED_CAPTCHA with 0 filled fields, got ${captchaResult.status}`);
    }

    const authResult = await openAndPrefillApplication({
      applicationId: testApp.id,
      targetUrl: `${baseUrl}/auth`,
      explicitUserAction: true,
      allowControlledTestPages: true,
      sessionConfig: { headless: true, keepOpen: false },
    });
    if (authResult.success || authResult.status !== 'BLOCKED_AUTH_OR_RESTRICTION' || authResult.filledFields.length !== 0) {
      throw new Error(`Expected BLOCKED_AUTH_OR_RESTRICTION with 0 filled fields, got ${authResult.status}`);
    }

    console.log('  ✓ CAPTCHA challenge detected and halted with 0 fields filled.');
    console.log('  ✓ Password/Login wall detected and halted with 0 fields filled.');

    console.log('\n================================================================');
    console.log(' ALL PHASE 9 BROWSER AUTOMATION TESTS PASSED (4/4)              ');
    console.log('================================================================\n');
  } catch (err) {
    console.error('\n❌ PHASE 9 BROWSER AUTOMATION TEST FAILED:', err);
    throw err;
  } finally {
    await browserSessionManager.closeAllSessions().catch(() => {});
    server.close();
    console.log('Cleaning up Phase 9 test data...');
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
      console.error('Error during Phase 9 cleanup:', cleanupErr);
    }
    await prisma.$disconnect();
  }
}

runBrowserAutomationTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
