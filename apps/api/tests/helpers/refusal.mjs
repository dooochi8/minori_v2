export async function refusalOf(response) {
  return [response.status, (await response.json()).code];
}
