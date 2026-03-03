export interface AIProvider {
  run(data: any): Promise<any>;
}
