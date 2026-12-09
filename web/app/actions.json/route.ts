const headers={'access-control-allow-origin':'*','access-control-allow-methods':'GET,OPTIONS','cache-control':'no-store',
  'access-control-allow-headers':'Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Blockchain-Ids, X-Accept-Action-Version'};
export function OPTIONS(){return new Response(null,{status:204,headers});}
export function GET(){return Response.json({rules:[{pathPattern:'/api/actions/sell',apiPath:'/api/actions/sell'}]},{headers});}
