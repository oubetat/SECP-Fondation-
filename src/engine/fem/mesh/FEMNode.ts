export class FEMNode {
  public boundaryTags?: string[];
  public regionIds?: string[];

  constructor(
    public id: string,
    public x: number,
    public y: number,
    public z: number = 0,
    boundaryTags: string[] = [],
    regionIds: string[] = []
  ) {
    this.boundaryTags = boundaryTags;
    this.regionIds = regionIds;
  }
}
