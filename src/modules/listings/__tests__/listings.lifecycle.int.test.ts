import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addPartnerStaff,
  admin,
  location,
  partner,
} from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import { createJobDefinitions } from '../../../jobs/definitions.js';
import { FakeOpenAI } from '../../../providers/openai/openai.fake.js';
import {
  adminListingDetailResponseSchema,
  partnerListingDetailResponseSchema,
  publicListingResponseSchema,
} from '../listings.schemas.js';

const ctx = createTestContext();

beforeEach(() => {
  ctx.jobs.clear();
  if (ctx.providers.openai instanceof FakeOpenAI) {
    ctx.providers.openai.reset();
  }
});

describe('listing lifecycle', () => {
  it('goes from partner draft to public in English and Pidgin', async () => {
    const place = await location();
    const business = await partner({
      paystackSubaccountCode: 'ACCT_lifecycle',
    });
    const { actor } = await addPartnerStaff(business);
    const reviewer = await admin({ role: 'REVIEWER' });

    const created = await request(ctx.app)
      .post('/v1/partner/listings')
      .set(actor.header)
      .send({
        vertical: 'STAY',
        name: 'Lifecycle Garden Suites',
        description: 'A quiet garden stay a short drive from the airport.',
        state: place.state,
        city: place.city,
        addressLine: '14 Garden Avenue',
        amenities: ['WiFi'],
        stayDetails: {
          propertyType: 'Hotel',
          checkInTime: '14:00',
          checkOutTime: '11:00',
        },
      });

    expect(created.status).toBe(201);
    const listing = partnerListingDetailResponseSchema.parse(created.body).data;
    expect(listing.status).toBe('DRAFT');

    const beforeSubmit = await request(ctx.app).get(`/v1/listings/${listing.slug}`);
    expect(beforeSubmit.status).toBe(404);

    const submitted = await request(ctx.app)
      .post(`/v1/partner/listings/${listing.id}/submit`)
      .set(actor.header);
    expect(submitted.status).toBe(200);
    expect(partnerListingDetailResponseSchema.parse(submitted.body).data.status).toBe(
      'PENDING_REVIEW',
    );
    expect(ctx.jobs.jobs).toHaveLength(1);

    if (!(ctx.providers.openai instanceof FakeOpenAI)) {
      throw new Error('tests must run with the fake OpenAI provider');
    }
    ctx.providers.openai.queueTranslation({
      name: 'Lifecycle Garden Suites',
      description: 'Na quiet garden place wey dey near airport.',
    });
    const translate = createJobDefinitions({
      prisma: ctx.prisma,
      providers: ctx.providers,
      audit: ctx.services.audit,
      model: 'test-model',
    }).find((definition) => definition.name === 'translate-listing');
    if (translate === undefined) {
      throw new Error('translate-listing is not registered');
    }
    await translate.handler(ctx.jobs.jobs[0]?.data);

    const reviewed = await request(ctx.app)
      .get(`/v1/admin/listings/${listing.id}`)
      .set(reviewer.actor.header);
    expect(reviewed.status).toBe(200);
    const adminDetail = adminListingDetailResponseSchema.parse(reviewed.body).data;
    expect(adminDetail.translations.pcm).toMatchObject({
      description: 'Na quiet garden place wey dey near airport.',
      isMachineTranslated: true,
    });

    const stillPending = await request(ctx.app).get(`/v1/listings/${listing.slug}`);
    expect(stillPending.status).toBe(404);

    const approved = await request(ctx.app)
      .post(`/v1/admin/listings/${listing.id}/approve`)
      .set(reviewer.actor.header);
    expect(approved.status).toBe(200);
    expect(adminListingDetailResponseSchema.parse(approved.body).data.status).toBe('APPROVED');

    const english = await request(ctx.app).get(`/v1/listings/${listing.slug}`);
    expect(english.status).toBe(200);
    const englishBody = publicListingResponseSchema.parse(english.body).data;
    expect(englishBody.translation).toMatchObject({
      locale: 'en',
      name: 'Lifecycle Garden Suites',
      isFallback: false,
    });

    const pidgin = await request(ctx.app).get(`/v1/listings/${listing.slug}?lang=pcm`);
    expect(pidgin.status).toBe(200);
    const pidginBody = publicListingResponseSchema.parse(pidgin.body).data;
    expect(pidginBody.translation).toMatchObject({
      locale: 'pcm',
      name: 'Lifecycle Garden Suites',
      description: 'Na quiet garden place wey dey near airport.',
      isFallback: false,
    });
  });
});
