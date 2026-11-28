const errorResponse = {
  description: 'Error',
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/Error' },
    },
  },
};

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'URL Shortener API',
    version: '1.0.0',
    description: 'Create short links, redirect visitors, and read click analytics.',
  },
  paths: {
    '/api/links': {
      post: {
        summary: 'Create a short link',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['url'],
                properties: {
                  url: { type: 'string', example: 'https://example.com/some/very/long/path' },
                  customCode: { type: 'string', example: 'my-link' },
                  expiresAt: { type: 'string', format: 'date-time' },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Created',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Link' } } },
          },
          '400': errorResponse,
          '409': errorResponse,
          '429': errorResponse,
        },
      },
    },
    '/api/links/{code}': {
      parameters: [{ name: 'code', in: 'path', required: true, schema: { type: 'string' } }],
      get: {
        summary: 'Get link details',
        responses: {
          '200': {
            description: 'OK',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Link' } } },
          },
          '404': errorResponse,
        },
      },
      delete: {
        summary: 'Delete a link and its click history',
        responses: { '204': { description: 'Deleted' }, '404': errorResponse },
      },
    },
    '/api/links/{code}/stats': {
      parameters: [{ name: 'code', in: 'path', required: true, schema: { type: 'string' } }],
      get: {
        summary: 'Click analytics for a link',
        responses: {
          '200': {
            description: 'OK',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Stats' } } },
          },
          '404': errorResponse,
        },
      },
    },
    '/{code}': {
      parameters: [{ name: 'code', in: 'path', required: true, schema: { type: 'string' } }],
      get: {
        summary: 'Redirect to the original URL (counts a click)',
        responses: {
          '302': { description: 'Redirect to the original URL' },
          '404': errorResponse,
          '410': errorResponse,
        },
      },
    },
    '/health': {
      get: {
        summary: 'Health check (also verifies the database connection)',
        responses: { '200': { description: 'OK' }, '503': { description: 'Database unavailable' } },
      },
    },
  },
  components: {
    schemas: {
      Link: {
        type: 'object',
        properties: {
          code: { type: 'string' },
          shortUrl: { type: 'string' },
          originalUrl: { type: 'string' },
          createdAt: { type: 'string', format: 'date-time' },
          expiresAt: { type: 'string', format: 'date-time', nullable: true },
          clickCount: { type: 'integer' },
        },
      },
      Stats: {
        type: 'object',
        properties: {
          code: { type: 'string' },
          originalUrl: { type: 'string' },
          createdAt: { type: 'string', format: 'date-time' },
          expiresAt: { type: 'string', format: 'date-time', nullable: true },
          totalClicks: { type: 'integer' },
          clicksByDay: {
            type: 'array',
            items: {
              type: 'object',
              properties: { date: { type: 'string', example: '2026-11-28' }, clicks: { type: 'integer' } },
            },
          },
          topReferrers: {
            type: 'array',
            items: {
              type: 'object',
              properties: { referrer: { type: 'string', example: 'news.example.org' }, clicks: { type: 'integer' } },
            },
          },
        },
      },
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string', example: 'VALIDATION_ERROR' },
              message: { type: 'string' },
              details: { type: 'array', items: { type: 'object' } },
            },
          },
        },
      },
    },
  },
};
